import {
  AdminAuthorization,
  ApplicationRegistration,
  DataAuthorization,
  DataRegistration,
  Grant,
  SocialAgentInvitation,
  dataModelContext,
} from '@janeirodigital/interop-data-model'
import type {
  AdminAuthorizationData,
  ApplicationRegistrationData,
  DataAuthorizationData,
  DataRegistrationData,
  GrantData,
  RegistrySetData,
  RoleData,
  SocialAgentInvitationData,
  SocialAgentRegistrationData,
} from '@janeirodigital/interop-data-model'
import {
  AS,
  INTEROP,
  LDP,
  LWS,
  ODRL,
  frameDoc,
  isAuxiliaryResource,
  jsonld,
} from '@janeirodigital/interop-utils'
import type { LanguageMap } from '@janeirodigital/interop-utils'
import { SpanStatusCode, trace } from '@opentelemetry/api'
import type { DatasetCore } from '@rdfjs/types'
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint'
import type { IBindings } from 'fetch-sparql-endpoint'
import { Store } from 'n3'

const fetcher = new SparqlEndpointFetcher()

export type SparqlBindingTerm = {
  termType: string
  value: string
  language?: string
  datatype?: { termType: string; value: string }
}

export interface SparqlTransport {
  fetchBindings(query: string): Promise<Array<Record<string, SparqlBindingTerm>>>
  fetchTriples(query: string): Promise<DatasetCore>
}

async function arrayifyStream<T>(stream: unknown): Promise<Array<T>> {
  const items: Array<T> = []
  for await (const item of stream as AsyncIterable<T>) {
    items.push(item)
  }
  return items
}

export function localSparqlTransport(sparqlEndpoint: string): SparqlTransport {
  return withSparqlTracing(
    {
      async fetchBindings(query) {
        const bindingsStream = await fetcher.fetchBindings(sparqlEndpoint, query)
        return arrayifyStream<IBindings>(bindingsStream)
      },
      async fetchTriples(query) {
        const quadsStream = await fetcher.fetchTriples(sparqlEndpoint, query)
        const store = new Store()
        store.addQuads(await arrayifyStream(quadsStream))
        return store
      },
    },
    sparqlEndpoint
  )
}

function sparqlForm(query: string): string {
  const match = /^\s*(SELECT|CONSTRUCT|DESCRIBE|ASK|UPDATE)\b/i.exec(query)
  return match ? match[1].toUpperCase() : 'SPARQL'
}

function resultCount(result: unknown): number | undefined {
  if (Array.isArray(result)) {
    return result.length
  }
  const size = (result as { size?: unknown } | null)?.size
  return typeof size === 'number' ? size : undefined
}

export function withSparqlTracing(transport: SparqlTransport, endpoint: string): SparqlTransport {
  const run = async <T>(query: string, fn: () => Promise<T>): Promise<T> =>
    trace.getTracer('sai-sparql').startActiveSpan('sparql.query', async (span) => {
      try {
        span.setAttribute('sai.sparql.endpoint', endpoint)
        span.setAttribute('sai.sparql.form', sparqlForm(query))
        if (span.isRecording()) {
          span.setAttribute('sai.sparql.query', query)
        }
        const result = await fn()
        if (span.isRecording()) {
          const count = resultCount(result)
          if (count !== undefined) {
            span.setAttribute('sai.sparql.resultCount', count)
          }
        }
        span.end()
        return result
      } catch (error) {
        span.recordException(error as Error)
        span.setStatus({ code: SpanStatusCode.ERROR })
        span.end()
        throw error
      }
    })
  return {
    async fetchBindings(query) {
      return run(query, () => transport.fetchBindings(query))
    },
    async fetchTriples(query) {
      return run(query, () => transport.fetchTriples(query))
    },
  }
}

export async function graphDoc(transport: SparqlTransport, iri: string): Promise<unknown> {
  const store = await transport.fetchTriples(
    `CONSTRUCT { ?s ?p ?o } WHERE {
  { GRAPH <${iri}> { ?s ?p ?o } }
  UNION
  { GRAPH <meta:${iri}> { ?s ?p ?o } }
}`
  )
  return jsonld.fromRDF(store)
}

export async function listContained(
  transport: SparqlTransport,
  containerIri: string
): Promise<Array<string>> {
  const bindings = await transport.fetchBindings(
    `SELECT DISTINCT ?child WHERE {
  GRAPH <meta:${containerIri}> { <${containerIri}> <${LWS.contains}> ?child }
}`
  )
  return bindings.map((binding) => binding.child.value).filter((iri) => !isAuxiliaryResource(iri))
}

export async function getContainingContainer(
  transport: SparqlTransport,
  iri: string
): Promise<string | undefined> {
  const bindings = await transport.fetchBindings(
    `SELECT ?parent WHERE {
  GRAPH ?g { <${iri}> <${LWS.partOf}> ?parent }
}`
  )
  return bindings[0]?.parent.value
}

export async function listRegistrationsByShapeTrees(
  transport: SparqlTransport,
  registryIri: string,
  shapeTrees: Array<string>
): Promise<Array<string>> {
  if (shapeTrees.length === 0) {
    return []
  }
  const trees = shapeTrees.map((tree) => `<${tree}>`).join(', ')
  const bindings = await transport.fetchBindings(
    `SELECT DISTINCT ?reg WHERE {
  GRAPH <meta:${registryIri}> { <${registryIri}> <${LWS.contains}> ?reg }
  GRAPH ?meta {
    ?reg a <${INTEROP.DataRegistration}> ;
         <${INTEROP.registeredShapeTree}> ?tree
  }
  FILTER(?tree IN (${trees}))
}`
  )
  return bindings.map((binding) => binding.reg.value)
}

export async function getSocialAgentRegistration(
  transport: SparqlTransport,
  iri: string
): Promise<SocialAgentRegistrationData> {
  const doc = await graphDoc(transport, iri)
  const node = await frameDoc(doc, dataModelContext, iri)
  return {
    id: iri,
    type: (node.type as Array<string> | undefined) ?? [],
    registeredAgent: node.registeredAgent as string,
    hasDataGrant: (node.hasDataGrant as Array<string>) ?? [],
    hasAdminGrant: (node.hasAdminGrant as Array<string>) ?? [],
    label: (node.label as LanguageMap | undefined) ?? {},
    note: (node.note as string | undefined) ?? undefined,
    reciprocalRegistration: (node.reciprocalRegistration as string | undefined) ?? undefined,
  }
}

export async function findSocialAgentRegistration(
  transport: SparqlTransport,
  socialAgentRegistryContainerIri: string,
  webId: string
): Promise<SocialAgentRegistrationData | undefined> {
  for (const iri of await listContained(transport, socialAgentRegistryContainerIri)) {
    const registration = await getSocialAgentRegistration(transport, iri)
    if (registration.registeredAgent === webId) {
      return registration
    }
  }
}

export async function getApplicationRegistration(
  transport: SparqlTransport,
  iri: string
): Promise<ApplicationRegistrationData> {
  const doc = await graphDoc(transport, iri)
  return ApplicationRegistration.fromJsonLd(doc, iri)
}

export async function findApplicationRegistration(
  transport: SparqlTransport,
  applicationRegistryContainerIri: string,
  webId: string
): Promise<ApplicationRegistrationData | undefined> {
  for (const iri of await listContained(transport, applicationRegistryContainerIri)) {
    const registration = await getApplicationRegistration(transport, iri)
    if (registration.registeredAgent === webId) {
      return registration
    }
  }
}

export async function getAdminAuthorization(
  transport: SparqlTransport,
  iri: string
): Promise<AdminAuthorizationData> {
  return AdminAuthorization.fromJsonLd(await graphDoc(transport, iri), iri)
}

export async function getAdminAuthorizations(
  transport: SparqlTransport,
  authorizationRegistryContainerIri: string
): Promise<Array<AdminAuthorizationData>> {
  const adminAuthorizations: Array<AdminAuthorizationData> = []
  for (const iri of await listContained(transport, authorizationRegistryContainerIri)) {
    const adminAuthorization = await getAdminAuthorization(transport, iri)
    if (adminAuthorization.type.includes(INTEROP.AdminAuthorization)) {
      adminAuthorizations.push(adminAuthorization)
    }
  }
  return adminAuthorizations
}

export async function findAdminAuthorization(
  transport: SparqlTransport,
  authorizationRegistryContainerIri: string,
  grantee: string
): Promise<AdminAuthorizationData | undefined> {
  for (const iri of await listContained(transport, authorizationRegistryContainerIri)) {
    const adminAuthorization = await getAdminAuthorization(transport, iri)
    if (
      adminAuthorization.type.includes(INTEROP.AdminAuthorization) &&
      adminAuthorization.grantee === grantee
    ) {
      return adminAuthorization
    }
  }
}

export async function getSocialAgentInvitation(
  transport: SparqlTransport,
  iri: string
): Promise<SocialAgentInvitationData> {
  const doc = await graphDoc(transport, iri)
  return SocialAgentInvitation.fromJsonLd(doc, iri)
}

export async function findSocialAgentInvitation(
  transport: SparqlTransport,
  invitationRegistryContainerIri: string,
  capabilityUrl: string
): Promise<SocialAgentInvitationData | undefined> {
  for (const iri of await listContained(transport, invitationRegistryContainerIri)) {
    const invitation = await getSocialAgentInvitation(transport, iri)
    if (invitation.capabilityUrl === capabilityUrl) {
      return invitation
    }
  }
}

export async function getDataRegistration(
  transport: SparqlTransport,
  iri: string
): Promise<DataRegistrationData> {
  const doc = await graphDoc(transport, iri)
  return DataRegistration.fromJsonLd(doc, iri)
}

export async function presentGraphs(
  transport: SparqlTransport,
  iris: Array<string>
): Promise<Set<string>> {
  if (iris.length === 0) {
    return new Set()
  }
  const resourceValues = iris.map((iri) => `<${iri}>`).join(' ')
  const metaValues = iris.map((iri) => `<meta:${iri}>`).join(' ')
  const bindings = await transport.fetchBindings(
    `SELECT DISTINCT ?g WHERE {
  { VALUES ?g { ${resourceValues} } GRAPH ?g { ?s ?p ?o } }
  UNION
  { VALUES ?g { ${metaValues} } GRAPH ?g { ?s ?p ?o } }
}`
  )
  const present = new Set<string>()
  for (const binding of bindings) {
    const graph = binding.g.value
    present.add(graph.startsWith('meta:') ? graph.slice('meta:'.length) : graph)
  }
  return present
}

export async function getRegistrationLinks(
  transport: SparqlTransport,
  registrationIri: string,
  predicate: string
): Promise<Array<string>> {
  const bindings = await transport.fetchBindings(
    `SELECT DISTINCT ?value WHERE {
  { GRAPH <${registrationIri}> { <${registrationIri}> <${predicate}> ?value } }
  UNION
  { GRAPH <meta:${registrationIri}> { <${registrationIri}> <${predicate}> ?value } }
}`
  )
  return [...new Set(bindings.map((binding) => binding.value.value))]
}

export async function getLinkedGrantOwners(
  transport: SparqlTransport,
  registrationIri: string
): Promise<Array<string>> {
  const bindings = await transport.fetchBindings(
    `SELECT DISTINCT ?owner WHERE {
  { GRAPH <${registrationIri}> { <${registrationIri}> <${INTEROP.hasDataGrant}> ?grant } }
  UNION
  { GRAPH <meta:${registrationIri}> { <${registrationIri}> <${INTEROP.hasDataGrant}> ?grant } }
  GRAPH ?graph {
    ?grant <${LWS.access}> ?policy .
    ?policy <${ODRL.permission}> ?permission .
    ?permission <${ODRL.target}> ?target .
    ?target <${INTEROP.dataOwner}> ?owner .
  }
}`
  )
  return [...new Set(bindings.map((binding) => binding.owner.value))]
}

export async function getReciprocalGrants(
  transport: SparqlTransport,
  registrationIri: string
): Promise<Array<GrantData>> {
  const linkBindings = await transport.fetchBindings(
    `SELECT DISTINCT ?grant WHERE {
  { GRAPH <${registrationIri}> { <${registrationIri}> <${INTEROP.hasDataGrant}> ?grant } }
  UNION
  { GRAPH <meta:${registrationIri}> { <${registrationIri}> <${INTEROP.hasDataGrant}> ?grant } }
}`
  )
  const grantIris = [...new Set(linkBindings.map((binding) => binding.grant.value))]
  if (grantIris.length === 0) {
    return []
  }

  const resourceValues = grantIris.map((iri) => `<${iri}>`).join(' ')
  const metaValues = grantIris.map((iri) => `<meta:${iri}>`).join(' ')
  const store = await transport.fetchTriples(
    `CONSTRUCT { ?s ?p ?o } WHERE {
  { VALUES ?g { ${resourceValues} } GRAPH ?g { ?s ?p ?o } }
  UNION
  { VALUES ?g { ${metaValues} } GRAPH ?g { ?s ?p ?o } }
}`
  )
  const doc = await jsonld.fromRDF(store)

  const grants: Array<GrantData> = []
  for (const iri of grantIris) {
    try {
      grants.push(await Grant.fromJsonLd(doc, iri))
    } catch {
      continue
    }
  }
  return grants
}

export async function getAccessGrant(transport: SparqlTransport, iri: string): Promise<GrantData> {
  const doc = await graphDoc(transport, iri)
  return Grant.fromJsonLd(doc, iri)
}

export async function getRegistryGrants(
  transport: SparqlTransport,
  grantRegistryIri: string
): Promise<Array<GrantData>> {
  const iris = await listContained(transport, grantRegistryIri)
  const grants = await Promise.all(
    iris.map(async (iri) => {
      try {
        return await getAccessGrant(transport, iri)
      } catch {
        return undefined
      }
    })
  )
  return grants.filter((grant): grant is GrantData => grant !== undefined)
}

export async function getDataAuthorization(
  transport: SparqlTransport,
  iri: string
): Promise<DataAuthorizationData> {
  const doc = await graphDoc(transport, iri)
  return DataAuthorization.fromJsonLd(doc, iri)
}

async function getDataAuthorizationIfPresent(
  transport: SparqlTransport,
  iri: string
): Promise<DataAuthorizationData | undefined> {
  const doc = await graphDoc(transport, iri)
  if (Array.isArray(doc) && doc.length === 0) {
    return undefined
  }
  return DataAuthorization.fromJsonLd(doc, iri)
}

export async function findRolesWithMember(
  transport: SparqlTransport,
  roleRegistryContainerIri: string,
  member: string
): Promise<Array<string>> {
  const bindings = await transport.fetchBindings(
    `SELECT DISTINCT ?role WHERE {
  { GRAPH <${roleRegistryContainerIri}> { <${roleRegistryContainerIri}> <${LDP.contains}> ?role } }
  UNION
  { GRAPH <meta:${roleRegistryContainerIri}> { <${roleRegistryContainerIri}> <${LWS.contains}> ?role } }
  GRAPH ?g { ?role <${INTEROP.hasMember}> <${member}> }
  FILTER(?g = ?role)
}`
  )
  return bindings.map((binding) => binding.role.value)
}

export async function findAuthorizationsForGrantee(
  transport: SparqlTransport,
  registrySet: RegistrySetData,
  grantee: string
): Promise<Array<DataAuthorizationData>> {
  const [iris, roleIris] = await Promise.all([
    listContained(transport, registrySet.hasAuthorizationRegistry.id),
    findRolesWithMember(transport, registrySet.hasRoleRegistry.id, grantee),
  ])
  const roleIriSet = new Set(roleIris)
  const authorizations = (
    await Promise.all(iris.map((iri) => getDataAuthorizationIfPresent(transport, iri)))
  ).filter(
    (dataAuthorization): dataAuthorization is DataAuthorizationData =>
      dataAuthorization !== undefined
  )
  return authorizations.filter(
    (dataAuthorization) =>
      dataAuthorization.type.includes(INTEROP.DataAuthorization) &&
      (dataAuthorization.grantee === grantee || roleIriSet.has(dataAuthorization.grantee))
  )
}

export async function findInheritingAuthorizations(
  transport: SparqlTransport,
  parentIri: string
): Promise<Array<string>> {
  const bindings = await transport.fetchBindings(
    `SELECT ?child WHERE {
  GRAPH ?g {
    ?child <${INTEROP.inheritsFromAuthorization}> <${parentIri}> .
  }
}`
  )
  return bindings.map((binding) => binding.child.value)
}

export async function getRole(
  transport: SparqlTransport,
  iri: string
): Promise<RoleData | undefined> {
  const doc = await graphDoc(transport, iri)
  if (Array.isArray(doc) && doc.length === 0) {
    return undefined
  }
  const node = (await frameDoc(doc, dataModelContext, iri)) as any
  const type = (node.type as Array<string> | undefined) ?? []
  if (!type.includes('Role') && !type.includes(INTEROP.Role)) {
    return undefined
  }
  return {
    id: iri,
    type,
    label: (node.label as LanguageMap | undefined) ?? {},
    members: node.members ?? [],
  }
}

export type GrantAuthority = {
  dataOwner: string
  grantedBy: string
  grantee: string
}

export async function getGrantsAuthority(
  transport: SparqlTransport,
  iris: Array<string>
): Promise<Map<string, GrantAuthority>> {
  if (iris.length === 0) {
    return new Map()
  }
  const values = iris.map((iri) => `<${iri}>`).join(' ')
  const bindings = await transport.fetchBindings(
    `SELECT ?grant ?dataOwner ?grantedBy ?grantee WHERE {
    GRAPH ?g {
      ?grant <${LWS.access}> ?policy .
      ?policy <${ODRL.permission}> ?permission .
      ?permission
        <${ODRL.assigner}> ?grantedBy;
        <${ODRL.assignee}> ?grantee;
        <${ODRL.target}> ?target .
      ?target <${INTEROP.dataOwner}> ?dataOwner .
    }
    VALUES ?grant { ${values} }
  }`
  )
  const result = new Map<string, GrantAuthority>()
  for (const binding of bindings) {
    result.set(binding.grant.value, {
      dataOwner: binding.dataOwner.value,
      grantedBy: binding.grantedBy.value,
      grantee: binding.grantee.value,
    })
  }
  return result
}

export type OpenSentAccessRequest = {
  sent: string
  request: string
  grantee: string
  grantedBy: string
  dataOwner: string
  shapeTrees: Array<string>
  instancesByShapeTree?: Record<string, Array<string>>
}

export async function getOpenSentAccessRequests(
  transport: SparqlTransport
): Promise<Array<OpenSentAccessRequest>> {
  const query = `
SELECT DISTINCT ?sent ?request ?grantee ?grantedBy ?dataOwner ?shapeTree ?instance WHERE {
  GRAPH ?g {
    ?sent a <${INTEROP.NeedBasedAccessRequestSent}> ;
          <${AS.object}> ?request .
    ?request a <${INTEROP.NeedBasedAccessRequest}> ;
             <${INTEROP.grantee}> ?grantee ;
             <${INTEROP.grantedBy}> ?grantedBy ;
             <${INTEROP.dataOwner}> ?dataOwner ;
             <${INTEROP.hasAccessNeedGroup}> ?needGroup .
    ?needGroup <${INTEROP.hasAccessNeed}> ?need .
    ?need <${INTEROP.registeredShapeTree}> ?shapeTree .
    OPTIONAL { ?need <${INTEROP.hasDataInstance}> ?instance }
  }
  # still open — no granted/archived activity referencing the same snapshot
  FILTER NOT EXISTS {
    GRAPH ?g2 {
      VALUES ?resolutionClass { <${INTEROP.AccessRequestGranted}> <${INTEROP.AccessRequestArchived}> }
      ?outcome a ?resolutionClass ; <${AS.object}> ?request .
    }
  }
}`
  const bindings = await transport.fetchBindings(query)
  const byRequest = new Map<string, OpenSentAccessRequest>()
  for (const b of bindings) {
    const key = b.request.value
    const entry = byRequest.get(key) ?? {
      sent: b.sent.value,
      request: key,
      grantee: b.grantee.value,
      grantedBy: b.grantedBy.value,
      dataOwner: b.dataOwner.value,
      shapeTrees: [],
    }
    const shapeTree = b.shapeTree.value
    if (!entry.shapeTrees.includes(shapeTree)) {
      entry.shapeTrees.push(shapeTree)
    }
    if (b.instance) {
      const instances = entry.instancesByShapeTree ?? {}
      const byTree = instances[shapeTree] ?? []
      if (!byTree.includes(b.instance.value)) {
        byTree.push(b.instance.value)
      }
      instances[shapeTree] = byTree
      entry.instancesByShapeTree = instances
    }
    byRequest.set(key, entry)
  }
  return [...byRequest.values()]
}

export async function getOpenAccessRequestsOnRegistry(
  transport: SparqlTransport,
  accessRequestRegistryContainerIri: string
): Promise<Array<{ id: string; grantee: string }>> {
  const query = `
SELECT DISTINCT ?request ?grantee WHERE {
  { GRAPH <${accessRequestRegistryContainerIri}> {
      <${accessRequestRegistryContainerIri}> <${LDP.contains}> ?request .
    }
  }
  UNION
  { GRAPH <meta:${accessRequestRegistryContainerIri}> {
      <${accessRequestRegistryContainerIri}> <${LWS.contains}> ?request .
    }
  }
  GRAPH ?request {
    ?request a <${INTEROP.NeedBasedAccessRequest}> ;
             <${INTEROP.grantee}> ?grantee .
  }
  # still open — no granted/denied activity referencing it
  FILTER NOT EXISTS {
    GRAPH ?resolution {
      VALUES ?resolutionClass { <${INTEROP.AuthorizationGranted}> <${INTEROP.AuthorizationDenied}> }
      ?resolution a ?resolutionClass ;
                  <${INTEROP.satisfiesAccessRequest}> ?request .
    }
  }
}`
  const bindings = await transport.fetchBindings(query)
  return bindings.map((b) => ({ id: b.request.value, grantee: b.grantee.value }))
}

export interface GranteeGrant {
  grant: string
  grantedBy: string
  shapeTree: string
  scope?: string
  instances?: Array<string>
}

export async function getAccessGrantsForGrantee(
  transport: SparqlTransport,
  webId: string
): Promise<Array<GranteeGrant>> {
  const query = `
SELECT DISTINCT ?grant ?grantedBy ?shapeTree ?scope ?source WHERE {
  GRAPH ?g {
    ?grant a <${LWS.AccessGrant}> ;
           <${LWS.access}> ?policy .
    ?policy <${ODRL.permission}> ?permission .
    OPTIONAL { ?policy <${INTEROP.scopeOfGrant}> ?scope }
    ?permission
      <${ODRL.assignee}> <${webId}> ;
      <${ODRL.target}> ?target .
    ?target <${INTEROP.dataOwner}> ?grantedBy ;
            <${INTEROP.registeredShapeTree}> ?shapeTree .
    OPTIONAL { ?target <${ODRL.source}> ?source }
  }
}`
  const bindings = await transport.fetchBindings(query)
  const byGrant = new Map<string, GranteeGrant>()
  for (const b of bindings) {
    const key = b.grant.value
    const entry = byGrant.get(key) ?? {
      grant: key,
      grantedBy: b.grantedBy.value,
      shapeTree: b.shapeTree.value,
    }
    if (b.scope) {
      entry.scope = b.scope.value
    }
    if (b.source && b.scope?.value === INTEROP.SelectedFromRegistry) {
      const instances = entry.instances ?? []
      if (!instances.includes(b.source.value)) {
        instances.push(b.source.value)
      }
      entry.instances = instances
    }
    byGrant.set(key, entry)
  }
  return [...byGrant.values()]
}
