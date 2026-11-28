import { discoverStorageDescription } from './discovery.ts'
import { fetchJsonLd, toStore } from './jsonld.ts'
import { getAllMatchingQuads } from './match.ts'
import { NOTIFY } from './namespaces.ts'
import type { WhatwgFetch } from './whatwg-fetch.ts'

const NOTIFICATION_CONTEXT = 'https://www.w3.org/ns/solid/notification/v1'

export interface NotificationChannel {
  id: string
  type: string
  topic: string | Array<string>
  receiveFrom?: string
  sendTo?: string
  sender?: string
}

export interface SubscriptionService {
  id: string
  channelType: string
  feature: Array<string>
}

export const ChannelType = {
  WebhookChannel2023: 'http://www.w3.org/ns/solid/notifications#WebhookChannel2023',
  WebSocketChannel2023: 'http://www.w3.org/ns/solid/notifications#WebSocketChannel2023',
} as const

export type ChannelType = (typeof ChannelType)[keyof typeof ChannelType]

export async function discoverSubscriptionService(
  resourceIri: string,
  channelType: string,
  fetch: WhatwgFetch
): Promise<SubscriptionService | undefined> {
  const storageDescriptionIri = await discoverStorageDescription(resourceIri, fetch)
  if (!storageDescriptionIri) {
    return undefined
  }
  const dataset = await toStore(
    (await fetchJsonLd(storageDescriptionIri, fetch)) as Record<string, unknown>,
    storageDescriptionIri
  )
  const serviceQuad = getAllMatchingQuads(dataset, undefined, NOTIFY.terms.channelType).find(
    (quad) => quad.object.value === channelType
  )
  if (!serviceQuad) {
    return undefined
  }
  const feature = getAllMatchingQuads(dataset, serviceQuad.subject, NOTIFY.terms.feature).map(
    (quad) => quad.object.value
  )
  return { id: serviceQuad.subject.value, channelType, feature }
}

export async function subscribeToNotificationChannel(
  fetch: WhatwgFetch,
  topic: string,
  channelType: string,
  sendTo?: string
): Promise<NotificationChannel> {
  const service = await discoverSubscriptionService(topic, channelType, fetch)
  if (!service) {
    throw new Error(`subscription service for channel type ${channelType} not found`)
  }
  const channel = {
    '@context': [NOTIFICATION_CONTEXT],
    type: channelType,
    topic,
    ...(sendTo ? { sendTo } : {}),
  }
  const response = await fetch(service.id, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/ld+json',
      Accept: 'application/ld+json',
    },
    body: JSON.stringify(channel),
  })
  if (!response.ok) {
    throw new Error(`failed subscribing to ${service.id}: ${response.status}`)
  }
  return (await response.json()) as NotificationChannel
}
