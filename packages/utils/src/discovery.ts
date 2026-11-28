import { documentValues, fetchJsonLd } from './jsonld.ts'
import {
  getAcl,
  getAgentRegistrationIri,
  getDescriptionResource,
  getLwsStorage,
  getStorageDescription,
  getUp,
} from './link-header.ts'
import { INTEROP, LWS, NOTIFY } from './namespaces.ts'
import type { WhatwgFetch } from './whatwg-fetch.ts'

export class RequestError extends Error {
  response: Response

  constructor(message: string, response: Response) {
    super(message)
    this.response = response
  }
}

export class AgentRegistrationDiscoveryError extends RequestError {
  constructor(response: Response) {
    super('Discovery: Agent Registration - request failed', response)
  }
}

export class DescriptionResourceDiscoveryError extends RequestError {
  constructor(response: Response) {
    super('Discovery: Resource Description - request failed', response)
  }
}

export class AccessResourceDiscoveryError extends RequestError {
  constructor(response: Response) {
    super('Discovery: Access Resource - request failed', response)
  }
}

export class StorageDescriptionDiscoveryError extends RequestError {
  constructor(response: Response) {
    super('Discovery: Storage Description - request failed', response)
  }
}

export async function discoverAuthorizationAgent(
  webId: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const doc = await fetchJsonLd(webId, fetch)
  return (await documentValues(doc, webId, INTEROP.hasAuthorizationAgent))[0]
}

type CidService = {
  type?: string | Array<string>
  serviceEndpoint?: string
}

export const CID_ACCEPT = 'application/cid'

function serviceTypeMatches(type: unknown, expected: string): boolean {
  return type === expected || type === expected.split('#').pop()
}

async function fetchCidServices(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<Array<Record<string, unknown>>> {
  const response = await fetch(resourceIri, { headers: { Accept: CID_ACCEPT } })
  if (!response.ok) {
    return []
  }
  let doc: unknown
  try {
    doc = await response.json()
  } catch {
    return []
  }
  if (!doc || typeof doc !== 'object') {
    return []
  }
  const raw = (doc as { service?: unknown }).service
  const services = Array.isArray(raw) ? raw : raw ? [raw] : []
  return services.filter(
    (service): service is Record<string, unknown> => Boolean(service) && typeof service === 'object'
  )
}

export async function discoverCidService(
  resourceIri: string,
  fetch: WhatwgFetch,
  serviceType: string
): Promise<string | undefined> {
  const services = await fetchCidServices(resourceIri, fetch)
  for (const service of services as Array<CidService>) {
    const types = Array.isArray(service.type) ? service.type : [service.type]
    if (!types.some((type) => serviceTypeMatches(type, serviceType))) {
      continue
    }
    if (typeof service.serviceEndpoint === 'string') {
      return service.serviceEndpoint
    }
  }
  return undefined
}

export async function discoverAccessRequestService(
  webId: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  return discoverCidService(webId, fetch, LWS.AccessRequestService)
}

export async function discoverAccessGrantService(
  webId: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  return discoverCidService(webId, fetch, LWS.AccessGrantService)
}

export async function discoverAgentRegistration(
  authorizationAgentIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const response = await fetch(authorizationAgentIri, { method: 'HEAD' })
  if (!response.ok) {
    throw new AgentRegistrationDiscoveryError(response)
  }
  const linkHeader = response.headers.get('Link')
  if (!linkHeader) {
    return undefined
  }
  return getAgentRegistrationIri(linkHeader)
}

export const AUXILIARY_DISCOVERY_ACCEPT = 'text/turtle, application/ld+json;q=0.9, */*;q=0.1'

export async function upContainer(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const response = await fetch(resourceIri, {
    method: 'HEAD',
    headers: { Accept: AUXILIARY_DISCOVERY_ACCEPT },
  })
  if (!response.ok) {
    return undefined
  }
  const linkHeader = response.headers.get('Link')
  if (!linkHeader) {
    return undefined
  }
  const up = getUp(linkHeader)
  return up ? new URL(up, resourceIri).toString() : undefined
}

export async function discoverDescriptionResource(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const response = await fetch(resourceIri, {
    method: 'HEAD',
    headers: { Accept: AUXILIARY_DISCOVERY_ACCEPT },
  })
  if (!response.ok) {
    throw new DescriptionResourceDiscoveryError(response)
  }
  const linkHeader = response.headers.get('Link')
  if (!linkHeader) {
    return undefined
  }
  return getDescriptionResource(linkHeader)
}

export async function discoverAccessResource(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const response = await fetch(resourceIri, {
    method: 'HEAD',
    headers: { Accept: AUXILIARY_DISCOVERY_ACCEPT },
  })
  if (!response.ok) {
    throw new AccessResourceDiscoveryError(response)
  }
  const linkHeader = response.headers.get('Link')
  if (!linkHeader) {
    return undefined
  }
  return getAcl(linkHeader)
}

export async function discoverStorageDescription(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const response = await fetch(resourceIri, { method: 'HEAD' })
  if (!response.ok) {
    throw new StorageDescriptionDiscoveryError(response)
  }
  const linkHeader = response.headers.get('Link')
  if (!linkHeader) {
    return undefined
  }
  return getStorageDescription(linkHeader)
}

export const LWS_STORAGE_DESCRIPTION_ACCEPT = 'application/lws+cid'

const LWS_STORAGE_ROOT_TYPES = new Set(['StorageRoot', 'https://www.w3.org/ns/lws#StorageRoot'])

export async function discoverLwsStorage(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const response = await fetch(resourceIri, { method: 'HEAD' })
  if (!response.ok) {
    return undefined
  }
  const linkHeader = response.headers.get('Link')
  if (!linkHeader) {
    return undefined
  }
  return getLwsStorage(linkHeader)
}

export async function fetchLwsStorageDescription(
  storage: string,
  fetch: WhatwgFetch
): Promise<Record<string, unknown> | undefined> {
  const response = await fetch(storage, {
    headers: { Accept: LWS_STORAGE_DESCRIPTION_ACCEPT },
  })
  if (!response.ok) {
    return undefined
  }
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!contentType.includes(LWS_STORAGE_DESCRIPTION_ACCEPT)) {
    return undefined
  }
  return (await response.json()) as Record<string, unknown>
}

export function descriptionStorageTypes(description: Record<string, unknown>): Array<string> {
  const raw = description.type
  const types = Array.isArray(raw) ? raw : raw ? [raw] : []
  return types.filter((type): type is string => typeof type === 'string')
}

export function descriptionHasStorageType(
  description: Record<string, unknown>,
  type: string
): boolean {
  const compact = type.slice(Math.max(type.lastIndexOf('#'), type.lastIndexOf('/')) + 1)
  return descriptionStorageTypes(description).some(
    (candidate) => candidate === type || candidate === compact
  )
}

export function storageRootFromDescription(
  description: Record<string, unknown>
): string | undefined {
  const rawServices = description.service
  const services = Array.isArray(rawServices) ? rawServices : rawServices ? [rawServices] : []
  for (const service of services) {
    if (!service || typeof service !== 'object') {
      continue
    }
    const record = service as Record<string, unknown>
    const types = Array.isArray(record.type) ? record.type : [record.type]
    if (!types.some((type) => LWS_STORAGE_ROOT_TYPES.has(type as string))) {
      continue
    }
    if (typeof record.serviceEndpoint === 'string') {
      return record.serviceEndpoint
    }
  }
  return undefined
}

export async function lwsStorageRoot(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  const storage = await discoverLwsStorage(resourceIri, fetch)
  if (!storage) {
    return undefined
  }
  const description = await fetchLwsStorageDescription(storage, fetch)
  if (!description) {
    return undefined
  }
  return storageRootFromDescription(description)
}

export async function requireLwsStorageRoot(
  resourceIri: string,
  fetch: WhatwgFetch
): Promise<string> {
  const storage = await lwsStorageRoot(resourceIri, fetch)
  if (!storage) {
    throw new Error(`cannot discover the LWS storage root of ${resourceIri}`)
  }
  return storage
}

export async function discoverAuthorizationRedirectEndpoint(
  authorizationAgentIri: string,
  fetch: WhatwgFetch
): Promise<string> {
  const doc = await fetchJsonLd(authorizationAgentIri, fetch)
  return (
    await documentValues(doc, authorizationAgentIri, INTEROP.hasAuthorizationRedirectEndpoint)
  )[0]
}

export async function discoverWebPushService(
  authorizationAgentIri: string,
  fetch: WhatwgFetch
): Promise<{ id: string; vapidPublicKey: string } | undefined> {
  const doc = await fetchJsonLd(authorizationAgentIri, fetch)
  const [id] = await documentValues(doc, authorizationAgentIri, INTEROP.pushService)
  const [vapidPublicKey] = await documentValues(doc, authorizationAgentIri, NOTIFY.vapidPublicKey)
  if (!id || !vapidPublicKey) {
    return
  }
  return { id, vapidPublicKey }
}
