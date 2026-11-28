import {
  getRegistrationLinks,
  localSparqlTransport,
} from '@janeirodigital/interop-authorization-agent'
import type { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import type { RegistrySetData } from '@janeirodigital/interop-data-model'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import { INTEROP } from '@janeirodigital/interop-utils'

import type { PodEndpointStore } from '../PodEndpointStore.js'
import type { SessionManager } from '../SessionManager.js'

export class ContextError extends Error {}

export function ownStorageOf(
  ctx: Pick<ResolvedContext, 'endpoints'>,
  iri: string
): string | undefined {
  return [...ctx.endpoints.keys()]
    .filter((pod) => iri === pod || iri.startsWith(pod))
    .toSorted((a, b) => b.length - a.length)[0]
}

export type ResolvedContext = {
  session: AuthorizationAgent
  registrySet: RegistrySetData
  webId: string
  userWebId: string
  endpoints: Map<string, string>
  storageFetch: (storage: string) => Promise<WhatwgFetch>
}

async function isAdminOf(userSession: AuthorizationAgent, orgWebId: string): Promise<boolean> {
  const registration = await userSession.findSocialAgentRegistration(orgWebId)
  if (!registration?.reciprocalRegistration) {
    return false
  }
  const markers = await getRegistrationLinks(
    localSparqlTransport(userSession.sparqlEndpoint),
    registration.reciprocalRegistration,
    INTEROP.hasAdminGrant
  )
  return markers.length > 0
}

export async function resolveContext(
  userSession: AuthorizationAgent,
  context: string,
  endpointStore: PodEndpointStore,
  sessionManager: SessionManager
): Promise<ResolvedContext> {
  if (context === userSession.webId) {
    return {
      session: userSession,
      registrySet: userSession.registrySet,
      webId: userSession.webId,
      userWebId: userSession.webId,
      endpoints: userSession.sparqlEndpoints,
      storageFetch: () => Promise.resolve(userSession.fetch),
    }
  }
  if (!(await isAdminOf(userSession, context))) {
    throw new ContextError(`not an admin of ${context}`)
  }
  const registrySet = await userSession.getRegistrySet(context)
  const records = await endpointStore.findSparqlByWebId(context)
  const endpoints = new Map(records.map((record) => [record.podUrl, record.endpoint]))
  return {
    session: userSession,
    registrySet,
    webId: context,
    userWebId: userSession.webId,
    endpoints,
    storageFetch: async (storage: string): Promise<WhatwgFetch> => {
      const own = ownStorageOf({ endpoints }, storage)
      return own
        ? sessionManager.storageFetch(userSession.webId, own)
        : sessionManager.impersonationFetch(userSession.webId, context, storage)
    },
  }
}
