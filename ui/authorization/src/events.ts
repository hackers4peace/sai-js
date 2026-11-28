import { useAppStore } from '@/store/app'

import { getRuntimeConfig } from './runtime-config'

export interface ActivityEvent {
  id: string
  type: Array<string>
  target?: string
  actor?: string
  object?: unknown
  createdAt: string
  status: 'pending' | 'done'
}

type StreamMessage = { type: 'activity'; activity: ActivityEvent } | { type: 'heartbeat' }

const HEARTBEAT_INTERVAL_MS = 30_000
const HEARTBEAT_TIMEOUT_MS = HEARTBEAT_INTERVAL_MS * 3
const INITIAL_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 30_000

let controller: AbortController | null = null
let heartbeatWatchdog: ReturnType<typeof setInterval> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let backoff = INITIAL_BACKOFF_MS
let lastDataAt = 0
let stopped = false

function fullRefresh() {
  const appStore = useAppStore()
  void appStore.listSocialAgents(true)
  void appStore.listApplications(true)
  void appStore.listRoles(true)
  void appStore.listSocialAgentInvitations(true)
  void appStore.refreshAuthorizations()
}

function registryOwner(activity: ActivityEvent): string | undefined {
  return activity.actor
}

function handleActivity(activity: ActivityEvent) {
  const appStore = useAppStore()
  appStore.recordActivity(activity)
  const owner = registryOwner(activity)
  if (
    activity.type.includes('AccessRequestGranted') ||
    activity.type.includes('AccessRequestArchived')
  ) {
    if (owner && appStore.currentContext() !== owner) {
      return
    }
    void appStore.listSocialAgents(true)
    return
  }
  if (activity.status !== 'done') {
    return
  }
  if (owner && appStore.currentContext() !== owner) {
    return
  }
  if (
    activity.type.includes('AuthorizationGranted') ||
    activity.type.includes('AuthorizationRevoked')
  ) {
    void appStore.listApplications(true)
    void appStore.listSocialAgents(true)
    if (activity.type.includes('AuthorizationRevoked')) {
      void appStore.refreshAuthorizations()
    }
  } else if (
    activity.type.includes('RoleMembershipChanged') ||
    activity.type.includes('RoleDeleted') ||
    activity.type.includes('RoleCreated')
  ) {
    void appStore.listSocialAgents(true)
    void appStore.listRoles(true)
  } else if (activity.type.includes('AgentRegistrationAdded')) {
    void appStore.listSocialAgents(true)
    void appStore.listSocialAgentInvitations(true)
  } else if (activity.type.includes('InvitationAccepted')) {
    void appStore.listSocialAgents(true)
    void appStore.listSocialAgentInvitations(true)
  } else if (activity.type.includes('InvitationCreated')) {
    void appStore.listSocialAgentInvitations(true)
  } else if (
    activity.type.includes('NeedBasedAccessRequestSent') ||
    activity.type.includes('NeedBasedAccessRequestReceived')
  ) {
    void appStore.listSocialAgents(true)
  } else if (activity.type.includes('DelegatedGrantsUpdated')) {
    void appStore.listSocialAgents(true)
  } else if (
    activity.type.includes('AdminAuthorizationGranted') ||
    activity.type.includes('AdminAuthorizationRevoked')
  ) {
    void appStore.listSocialAgents(true)
  }
}

function handleMessage(line: string) {
  if (!line) {
    return
  }
  try {
    const message = JSON.parse(line) as StreamMessage
    if (message.type === 'activity') {
      handleActivity(message.activity)
    }
  } catch {
    return
  }
}

function scheduleReconnect() {
  if (stopped) {
    return
  }
  clearTimers()
  reconnectTimer = setTimeout(() => {
    void open()
  }, backoff)
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
}

function clearTimers() {
  if (heartbeatWatchdog) {
    clearInterval(heartbeatWatchdog)
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
  }
  heartbeatWatchdog = null
  reconnectTimer = null
}

async function open() {
  if (stopped) {
    return
  }
  controller = new AbortController()
  try {
    const response = await fetch(`${getRuntimeConfig().backendBaseUrl}/.sai/events`, {
      credentials: 'include',
      signal: controller.signal,
    })
    if (!response.ok || !response.body) {
      throw new Error(`stream returned ${response.status}`)
    }

    backoff = INITIAL_BACKOFF_MS
    lastDataAt = Date.now()
    fullRefresh()

    heartbeatWatchdog = setInterval(() => {
      if (Date.now() - lastDataAt > HEARTBEAT_TIMEOUT_MS) {
        controller?.abort()
      }
    }, HEARTBEAT_INTERVAL_MS)

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      lastDataAt = Date.now()
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        handleMessage(line)
      }
    }
  } catch {
    return
  } finally {
    if (!stopped) {
      scheduleReconnect()
    }
  }
}

export function startEvents() {
  stopped = false
  void open()
}

export function stopEvents() {
  stopped = true
  clearTimers()
  controller?.abort()
  controller = null
}
