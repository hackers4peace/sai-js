import {
  AgentRegistry,
  createSocialAgentRegistration,
  localSparqlTransport,
  setAcr,
} from '@janeirodigital/interop-authorization-agent'
import type {
  EmbeddedSocialAgentInvitation,
  SocialAgentId,
  SocialAgentRegistrationData,
} from '@janeirodigital/interop-data-model'
import { SocialAgentRegistration } from '@janeirodigital/interop-data-model'
const loadSocialAgentRegistration = loader(SocialAgentRegistration.fromJsonLd)

import {
  ChannelType,
  HttpStatusError,
  discoverAuthorizationAgent,
  loader,
  subscribeToNotificationChannel,
} from '@janeirodigital/interop-utils'

import { buildAccountLoginStorage } from '../../builders/accountLoginStorage.js'
import { buildSessionManager } from '../../builders/sessionManager.js'
import { ReciprocalWebhookStore } from '../../ReciprocalWebhookStore.js'
import {
  deleteReciprocalMirror as deleteMirror,
  updateReciprocalMirror,
} from '../../services/ReciprocalMirror.js'

function webhookTargetUrl(): string {
  return `${process.env.CSS_BASE_URL}.sai/reciprocal-webhook/${crypto.randomUUID()}`
}

export interface ReciprocalWebhookInput {
  accountId: string
  webId: string
  peerId: string
  topic: string
}

export interface AcceptInvitationOutput {
  inviterWebId: string
  registration: SocialAgentRegistrationData
}

export async function invitationAcceptance(
  webId: string,
  object: EmbeddedSocialAgentInvitation
): Promise<AcceptInvitationOutput> {
  const manager = buildSessionManager()
  const session = await manager.getSession(webId)
  const response = await session.fetch(object.capabilityUrl, { method: 'POST' })
  if (!response.ok) {
    throw new Error(`accepting capability url failed: ${response.status}`)
  }
  const inviterWebId = (await response.text()).trim()
  if (!inviterWebId) {
    throw new Error('can not accept invitation without webid')
  }

  let registration = await session.findSocialAgentRegistration(inviterWebId)
  if (!registration) {
    registration = await AgentRegistry.addSocialAgentRegistration(
      session.registrySet.hasSocialAgentRegistry,
      {
        fetch: session.fetch,
        randomUUID: session.randomUUID,
        identifierStrategies: session.identifierStrategies,
      },
      localSparqlTransport(session.sparqlEndpoint),
      { agent: webId, client: session.agentId },
      inviterWebId,
      object.label,
      object.note
    )
  }
  return { inviterWebId, registration }
}

export async function reciprocalRegistration(
  webId: string,
  registration: SocialAgentRegistrationData,
  accountId: string
): Promise<ReciprocalWebhookInput> {
  const manager = buildSessionManager()
  const session = await manager.getSession(webId)
  let loaded = await loadSocialAgentRegistration(registration.id, session.fetch).catch(
    (): undefined => undefined
  )
  if (!loaded) {
    await createSocialAgentRegistration(
      session.registrySet.hasSocialAgentRegistry,
      { ...registration, hasDataGrant: [], hasAdminGrant: [] },
      session.fetch
    )
    const peerUas = await discoverAuthorizationAgent(registration.registeredAgent, session.fetch)
    await setAcr(
      registration,
      session.fetch,
      { agent: webId, client: session.agentId },
      { agent: registration.registeredAgent, client: peerUas }
    )
    loaded = await loadSocialAgentRegistration(registration.id, session.fetch)
  }
  if (loaded.registeredAgent !== registration.registeredAgent) {
    throw new Error(
      `invalid payload - peerId: ${registration.registeredAgent}, registrationId: ${registration.id}, registeredAgent: ${loaded.registeredAgent}`
    )
  }
  if (!loaded.reciprocalRegistration) {
    await session.discoverAndUpdateReciprocal(loaded)
  }
  if (!loaded.reciprocalRegistration) {
    throw new Error(`reciprocal registration from ${registration.registeredAgent} was not found`)
  }
  return {
    accountId,
    webId,
    peerId: registration.registeredAgent,
    topic: loaded.reciprocalRegistration,
  }
}

export interface SyncReciprocalMirrorInput {
  webId: SocialAgentId
  peerId: SocialAgentId
}

export interface SyncReciprocalMirrorResult {
  peerGone: boolean
}

function isPeerGone(error: unknown, reciprocalIri: string): boolean {
  return (
    error instanceof HttpStatusError &&
    error.iri === reciprocalIri &&
    (error.status === 404 || error.status === 410)
  )
}

function ownerEndpoint(session: { sparqlEndpoint: string }): string {
  return session.sparqlEndpoint
}

export async function syncReciprocalMirror(
  payload: SyncReciprocalMirrorInput
): Promise<SyncReciprocalMirrorResult> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registration = await session.findSocialAgentRegistration(payload.peerId.id)
  if (!registration?.reciprocalRegistration) {
    return { peerGone: false }
  }
  try {
    await updateReciprocalMirror(session, registration, ownerEndpoint(session))
    return { peerGone: false }
  } catch (error) {
    if (!isPeerGone(error, registration.reciprocalRegistration)) {
      throw error
    }
    await deleteMirror(registration, ownerEndpoint(session))
    return { peerGone: true }
  }
}

export async function deleteReciprocalMirror(payload: {
  webId: SocialAgentId
  peerId: SocialAgentId
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registration = await session.findSocialAgentRegistration(payload.peerId.id)
  if (!registration?.reciprocalRegistration) {
    return
  }
  await deleteMirror(registration, ownerEndpoint(session))
}

export async function reciprocalWebhook(payload: ReciprocalWebhookInput): Promise<void> {
  const store = new ReciprocalWebhookStore(await buildAccountLoginStorage())
  await store.handle()
  const existing = await store.findAllBetween(payload.webId, payload.peerId)
  if (existing.length) {
    return
  }

  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId)
  const channel = await subscribeToNotificationChannel(
    session.fetch,
    payload.topic,
    ChannelType.WebhookChannel2023,
    webhookTargetUrl()
  )
  await store.create(payload.accountId, payload.webId, payload.peerId, channel)
}
