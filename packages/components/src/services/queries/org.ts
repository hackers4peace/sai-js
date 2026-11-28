import {
  findAdminAuthorization,
  findApplicationRegistration,
  findSocialAgentInvitation,
  findSocialAgentRegistration,
  getAdminAuthorizations,
  getApplicationRegistration,
  getDataAuthorization,
  getAccessGrant,
  getAccessGrantsForGrantee,
  getDataRegistration,
  getContainingContainer,
  getOpenAccessRequestsOnRegistry,
  getOpenSentAccessRequests,
  getLinkedGrantOwners,
  getReciprocalGrants,
  getRegistrationLinks,
  getRole,
  getSocialAgentInvitation,
  getSocialAgentRegistration,
  listContained,
  listRegistrationsByShapeTrees,
  localSparqlTransport,
  withSparqlTracing,
} from '@janeirodigital/interop-authorization-agent'
import type {
  SparqlBindingTerm,
  SparqlTransport,
} from '@janeirodigital/interop-authorization-agent'
import type { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import { discoverAuthorizationAgent, toStore } from '@janeirodigital/interop-utils'

import type { ResolvedContext } from '../Context.js'

export {
  getAccessGrantsForGrantee,
  getOpenAccessRequestsOnRegistry,
  getOpenSentAccessRequests,
  findAdminAuthorization,
  findApplicationRegistration,
  findSocialAgentInvitation,
  findSocialAgentRegistration,
  getAdminAuthorizations,
  getApplicationRegistration,
  getDataAuthorization,
  getAccessGrant,
  getDataRegistration,
  getContainingContainer,
  getLinkedGrantOwners,
  getReciprocalGrants,
  getRegistrationLinks,
  getRole,
  getSocialAgentInvitation,
  getSocialAgentRegistration,
  listContained,
  listRegistrationsByShapeTrees,
}
export type { SparqlTransport }

async function adminSparqlQuery(
  adminSession: AuthorizationAgent,
  orgWebId: string,
  query: string,
  podUrl?: string
): Promise<Response> {
  let orgAA: string | undefined
  try {
    orgAA = await discoverAuthorizationAgent(orgWebId, adminSession.fetch)
  } catch {
    throw new Error(`cannot discover authorization agent for ${orgWebId}`)
  }
  if (!orgAA) {
    throw new Error(`cannot discover authorization agent for ${orgWebId}`)
  }
  const url = new URL(
    `${new URL(orgAA).origin}/.sai/sparql-admin/${Buffer.from(orgWebId).toString('base64url')}`
  )
  if (podUrl) {
    url.searchParams.set('pod', podUrl)
  }
  const response = await adminSession.fetch(url.href, {
    method: 'QUERY',
    headers: {
      'Content-Type': 'application/sparql-query',
      Accept: 'application/sparql-results+json, application/ld+json',
    },
    body: query,
  })
  if (!response.ok) {
    throw new Error(`sparql-admin ${response.status} for ${orgWebId}: ${await response.text()}`)
  }
  return response
}

function termFromJson(term: Record<string, string>): SparqlBindingTerm {
  switch (term.type) {
    case 'uri':
      return { termType: 'NamedNode', value: term.value }
    case 'bnode':
      return { termType: 'BlankNode', value: term.value }
    case 'literal': {
      const language = term['xml:lang']
      if (language) {
        return {
          termType: 'Literal',
          value: term.value,
          language,
          datatype: {
            termType: 'NamedNode',
            value: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString',
          },
        }
      }
      return {
        termType: 'Literal',
        value: term.value,
        language: '',
        datatype: {
          termType: 'NamedNode',
          value: term.datatype ?? 'http://www.w3.org/2001/XMLSchema#string',
        },
      }
    }
    default:
      throw new Error(`unknown SPARQL result term: ${JSON.stringify(term)}`)
  }
}

function adminSparqlTransport(
  adminSession: AuthorizationAgent,
  orgWebId: string,
  podUrl?: string
): SparqlTransport {
  return withSparqlTracing(
    {
      async fetchBindings(query) {
        const response = await adminSparqlQuery(adminSession, orgWebId, query, podUrl)
        const json = (await response.json()) as {
          head: { vars: Array<string> }
          results?: { bindings: Array<Record<string, Record<string, string>>> }
          boolean?: boolean
        }
        if (json.boolean !== undefined) {
          throw new Error(`unexpected ASK result for query: ${query}`)
        }
        return (json.results?.bindings ?? []).map((binding) =>
          Object.fromEntries(
            Object.entries(binding).map(([name, term]) => [name, termFromJson(term)])
          )
        )
      },
      async fetchTriples(query) {
        const response = await adminSparqlQuery(adminSession, orgWebId, query, podUrl)
        return toStore((await response.json()) as Record<string, unknown>)
      },
    },
    `/.sai/sparql-admin/${Buffer.from(orgWebId).toString('base64url')}`
  )
}

export function sparqlTransportFor(ctx: ResolvedContext): SparqlTransport {
  return ctx.webId === ctx.userWebId
    ? localSparqlTransport(ctx.session.sparqlEndpoint)
    : adminSparqlTransport(ctx.session, ctx.webId)
}

export function sparqlTransportForPod(ctx: ResolvedContext, podUrl: string): SparqlTransport {
  return ctx.webId === ctx.userWebId
    ? ctx.session.sparqlTransportFor(podUrl)
    : adminSparqlTransport(ctx.session, ctx.webId, podUrl)
}

export function contextPod(ctx: ResolvedContext, iri: string): string | undefined {
  let podUrl: string | undefined
  for (const url of ctx.endpoints.keys()) {
    if ((iri === url || iri.startsWith(url)) && (!podUrl || url.length > podUrl.length)) {
      podUrl = url
    }
  }
  return podUrl
}

export async function containingContainer(
  ctx: ResolvedContext,
  resourceIri: string
): Promise<string | undefined> {
  const podUrl = contextPod(ctx, resourceIri)
  if (!podUrl) {
    return undefined
  }
  return getContainingContainer(sparqlTransportForPod(ctx, podUrl), resourceIri)
}
