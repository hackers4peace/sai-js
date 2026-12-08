import type { BrowserContext, Page } from 'playwright'

import { URLS } from './actors.ts'

export type EventKind = 'activity' | 'http' | 'error' | 'system'

export interface TimelineEvent {
  at: string
  role: string
  kind: EventKind
  summary: string
  detail?: unknown
}

export type Emit = (event: Omit<TimelineEvent, 'at'>) => void

/** The Vite dev servers: everything they serve is UI code, except navigations. */
const APP_HOSTS = new Set([new URL(URLS.app).hostname, new URL(URLS.auth).hostname])

/**
 * The HTTP lane: what a role's browser asks of the SAI services (auth,
 * registry, data pods, WebIDs), plus page navigations to see the redirects
 * between the app and the authorization UI. RPC failures travel as HTTP 200
 * with a Failure/Defect exit in the body (ui/authorization/e2e/support.ts
 * attachDiagnostics), so those are read and flagged too.
 */
export function tapHttp(context: BrowserContext, role: string, emit: Emit): void {
  context.on('response', async (response) => {
    const request = response.request()
    const url = new URL(request.url())
    if (!url.hostname.endsWith('.docker') || request.method() === 'OPTIONS') {
      return
    }
    if (APP_HOSTS.has(url.hostname) && request.resourceType() !== 'document') {
      return
    }
    if (url.pathname === '/.sai/events' || url.pathname.startsWith('/otlp')) {
      return
    }
    if (
      request.resourceType() === 'document' &&
      url.pathname === '/.well-known/openid-configuration'
    ) {
      return // the activity tap's own page
    }
    const status = response.status()
    // a 401 is the first leg of the LWS/OAuth handshake (challenge → token → retry)
    let kind: EventKind = status >= 400 && status !== 401 ? 'error' : 'http'
    let rpc = ''
    if (url.pathname.endsWith('/.sai/api')) {
      rpc = request.postData()?.match(/"tag":"([A-Za-z]+)"/)?.[1] ?? 'rpc'
      const body = await response.text().catch(() => '')
      if (/"Failure"|"Defect"/.test(body)) {
        kind = 'error'
      }
    }
    const location = response.headers()['location']
    const where = `${url.host}${url.pathname}`
    emit({
      role,
      kind,
      summary: `${request.method()} ${status} ${where}${rpc ? ` · ${rpc}` : ''}${location ? ` → ${location}` : ''}${status === 401 ? ' · auth challenge' : ''}`,
      detail: { url: request.url(), type: request.resourceType() },
    })
  })
}

interface StreamMessage {
  type?: string
  activity?: { type?: string | Array<string>; status?: string; [key: string]: unknown }
  [key: string]: unknown
}

function summarize(message: StreamMessage): string {
  if (message.type === 'activity' && message.activity) {
    const types = [message.activity.type ?? []].flat().filter((type) => type !== 'Activity')
    return `${types.join(', ') || 'Activity'} · ${message.activity.status ?? '?'}`
  }
  return message.type ?? 'message'
}

/**
 * The SAI activity stream of one role: a tab on the authorization server's
 * origin reads GET /.sai/events with the role's account cookie and forwards
 * every NDJSON line (ui/authorization/e2e/support.ts watchActivityDone). The page is
 * a public well-known document, so visiting it does not refresh the account
 * cookie. Until the role is signed in the stream answers 401; the tap retries.
 */
export async function tapActivity(
  context: BrowserContext,
  role: string,
  emit: Emit
): Promise<Page> {
  let lastStatus = ''
  const page = await context.newPage()
  await page.exposeFunction('saiEvent', (line: string) => {
    try {
      const message = JSON.parse(line) as StreamMessage
      if (message.type === 'heartbeat') {
        return // keep-alive, every few seconds
      }
      emit({ role, kind: 'activity', summary: summarize(message), detail: message })
    } catch {
      emit({ role, kind: 'activity', summary: 'unparsed line', detail: line })
    }
  })
  await page.exposeFunction('saiStatus', (status: string) => {
    if (status !== lastStatus) {
      lastStatus = status
      emit({ role, kind: 'system', summary: `activity stream: ${status}` })
    }
  })
  await page.goto(`${URLS.authServer}/.well-known/openid-configuration`)
  void page
    .evaluate(async (label) => {
      document.title = `${label} · SAI activity tap`
      const w = window as unknown as {
        saiEvent: (line: string) => Promise<void>
        saiStatus: (status: string) => Promise<void>
      }
      for (;;) {
        try {
          const response = await fetch('/.sai/events', { credentials: 'include' })
          if (response.status !== 200 || !response.body) {
            await w.saiStatus(`not signed in (${response.status})`)
            await new Promise<void>((resolve) => {
              setTimeout(resolve, 2000)
            })
            continue
          }
          await w.saiStatus('connected')
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) {
              break
            }
            buffer += decoder.decode(value, { stream: true })
            let newline = buffer.indexOf('\n')
            while (newline >= 0) {
              const line = buffer.slice(0, newline).trim()
              buffer = buffer.slice(newline + 1)
              if (line) {
                await w.saiEvent(line)
              }
              newline = buffer.indexOf('\n')
            }
          }
          await w.saiStatus('disconnected')
        } catch (error) {
          await w.saiStatus(`error: ${String(error)}`)
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 2000)
        })
      }
    }, role)
    .catch(() => undefined) // the page closed
  return page
}
