import type { RoleUsage } from '@janeirodigital/interop-authorization-agent'
import {
  ActivityRegistry,
  RoleRegistry,
  ensureApplicationRegistration,
  getApplicationRegistration,
  getAccessGrant,
  getRegistryGrants,
  getSocialAgentRegistration,
  invalidGrantsAfterRemoval,
  listContained,
  localSparqlTransport,
  presentGraphs,
  replaceAccessGrants,
  storeDataAuthorizations,
} from '@janeirodigital/interop-authorization-agent'
import {
  ClientIdDocument,
  Role,
  accessGrantAcrJsonLd,
  dataModelContext,
  getAccessGrantIris,
  grantAssigner,
  grantDataOwner,
  grantGrantee,
  isActivityClass,
  toJsonLd,
} from '@janeirodigital/interop-data-model'
import type {
  ActivityData,
  AgentId,
  AgentOrRoleId,
  AuthorizationGranted,
  DataAuthorizationData,
  DataAuthorizationId,
  DelegatedGrantsUpdated,
  FinalDataAuthorizationData,
  FinalGrantData,
  GeneratedGrants,
  GrantData,
  GrantId,
  RoleData,
  RoleId,
  SocialAgentId,
} from '@janeirodigital/interop-data-model'
const loadRole = loader(Role.fromJsonLd)
const loadClientIdDocument = loader(ClientIdDocument.fromJsonLd)

import {
  INTEROP,
  LWS,
  discoverAuthorizationAgent,
  getAcl,
  loader,
  putJsonLd,
  withContext,
} from '@janeirodigital/interop-utils'

import { buildSessionManager } from '../../builders/sessionManager.js'
import { mirroredGrants } from '../../services/ReciprocalMirror.js'
import { delegatedGrantTrees, grantTrees, pairTrees } from './check-equivalence.js'

export interface FindAffectedAuthorizationsInput {
  webId: SocialAgentId
  peerId: SocialAgentId
  roleId?: RoleId
  activityId?: string
}

export interface CreateGrantsInput {
  webId: SocialAgentId
  authorizationGrantee: AgentOrRoleId
}

export interface CreateGrantsForAgentInput {
  webId: SocialAgentId
  grantee: AgentId
}

export interface GenerateGrantsInput {
  webId: SocialAgentId
  grantee: AgentId
  dataAuthorizations: Array<DataAuthorizationId>
}

export interface GetAuthorizationsInput {
  webId: SocialAgentId
  peerId: AgentId
}

export interface CheckEquivalenceInput {
  webId: SocialAgentId
  grantee: AgentId
  generated: GeneratedGrants
  existing: Array<GrantId>
  ownGrantIds?: Array<string>
}

export interface EquivalenceResult {
  reusedSourceIds: Array<string>
  reusedDelegatedIndexes: Array<number>
  reusedExisting: Array<GrantId>
}

export async function findAffectedGrantees(
  payload: FindAffectedAuthorizationsInput
): Promise<Array<AgentOrRoleId>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  return session.findAffectedGrantees(payload.peerId.id, payload.roleId?.id)
}

export async function findRoleUsage(payload: {
  webId: SocialAgentId
  roleId: RoleId
}): Promise<RoleUsage> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  return session.findRoleUsage(payload.roleId.id)
}

export async function getGrantees(payload: {
  webId: SocialAgentId
  grantee: AgentOrRoleId
}): Promise<Array<AgentId>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  return session.getGrantees(payload.grantee)
}

export interface ListGranteeRegistrationsInput {
  webId: SocialAgentId
}

export async function listGranteeRegistrations(
  payload: ListGranteeRegistrationsInput
): Promise<Array<AgentId>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const grantees = new Map<string, AgentId>()
  const add = (registration: { registeredAgent: string; type: Array<string> }) => {
    const agent = registration.registeredAgent
    if (!agent || grantees.has(agent)) {
      return
    }
    const type = registration.type.includes(INTEROP.ApplicationRegistration)
      ? INTEROP.Application
      : INTEROP.SocialAgent
    grantees.set(agent, { id: agent, type: [type] })
  }
  for (const iri of await listContained(transport, session.registrySet.hasSocialAgentRegistry.id)) {
    const registration = await getSocialAgentRegistration(transport, iri).catch(() => undefined)
    if (registration) {
      add(registration)
    }
  }
  for (const iri of await listContained(transport, session.registrySet.hasApplicationRegistry.id)) {
    const registration = await getApplicationRegistration(transport, iri).catch(() => undefined)
    if (registration) {
      add(registration)
    }
  }
  return [...grantees.values()]
}

export interface ReciprocalPair {
  peerId: AgentId
  registrationId: string
  reciprocalIri: string
}

export async function listReciprocalRegistrations(payload: {
  webId: SocialAgentId
}): Promise<Array<ReciprocalPair>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const pairs: Array<ReciprocalPair> = []
  for (const iri of await listContained(transport, session.registrySet.hasSocialAgentRegistry.id)) {
    const registration = await getSocialAgentRegistration(transport, iri).catch(() => undefined)
    if (!registration?.reciprocalRegistration) {
      continue
    }
    pairs.push({
      peerId: { id: registration.registeredAgent, type: [INTEROP.SocialAgent] },
      registrationId: registration.id,
      reciprocalIri: registration.reciprocalRegistration,
    })
  }
  return pairs
}

export async function findIncompleteReciprocalMirrors(payload: {
  webId: SocialAgentId
}): Promise<Array<ReciprocalPair>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const incomplete: Array<ReciprocalPair> = []
  for (const pair of await listReciprocalRegistrations(payload)) {
    const linked = await mirroredGrants(session.sparqlEndpoint, pair.reciprocalIri)
    const present = await presentGraphs(transport, [pair.reciprocalIri, ...linked])
    if (!present.has(pair.reciprocalIri) || linked.some((iri) => !present.has(iri))) {
      incomplete.push(pair)
    }
  }
  return incomplete
}

export async function updateRoleInRegistry(payload: {
  webId: SocialAgentId
  role: RoleData
}): Promise<Array<string>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const before = await loadRole(payload.role.id, session.fetch)
  await RoleRegistry.updateRole(
    session.registrySet.hasRoleRegistry,
    session.fetch,
    payload.role.id,
    payload.role.label,
    payload.role.members
  )
  return before.members
}

export async function deleteRoleFromRegistry(payload: {
  webId: SocialAgentId
  role: RoleData
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const existing = await loadRole(payload.role.id, session.fetch).catch((): undefined => undefined)
  if (!existing) {
    return
  }
  await RoleRegistry.deleteRole(session.registrySet.hasRoleRegistry, session.fetch, payload.role.id)
}

export async function createRoleAtId(payload: {
  webId: SocialAgentId
  role: RoleData
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const existing = await loadRole(payload.role.id, session.fetch).catch((): undefined => undefined)
  if (existing) {
    return
  }
  await session.createIdentifierResource(
    session.registrySet.hasRoleRegistry.id,
    payload.role.id,
    false,
    withContext(dataModelContext, payload.role)
  )
}

export async function getAuthorizations(
  payload: GetAuthorizationsInput
): Promise<Array<DataAuthorizationId>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const authorizations = await session.findAuthorizationsForAgent(payload.peerId.id)
  return authorizations.map((dataAuthorization) => ({
    id: dataAuthorization.id,
    type: dataAuthorization.type,
  }))
}

export async function generateGrants(payload: GenerateGrantsInput): Promise<GeneratedGrants> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  return session.generateAccessGrants(
    payload.dataAuthorizations.map((dataAuthorization) => dataAuthorization.id),
    payload.grantee.id
  )
}

export async function getExistingGrants(payload: {
  webId: SocialAgentId
  peerId: AgentId
}): Promise<Array<GrantId>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const agentRegistration = await session.findRegistration(payload.peerId.id)
  if (!agentRegistration) {
    throw new Error('agent registration for the peer does not exist')
  }
  return getAccessGrantIris(agentRegistration).map((id) => ({ id, type: [LWS.AccessGrant] }))
}

export interface GetExistingGrantBodiesInput {
  webId: SocialAgentId
  grants: Array<GrantId>
}

export async function getExistingGrantBodies(
  payload: GetExistingGrantBodiesInput
): Promise<Array<GrantData>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const bodies = new Map<string, GrantData>()
  const attempted = new Set<string>()
  const queue = [
    ...new Set(
      payload.grants
        .map((grant) => grant.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    ),
  ]
  while (queue.length > 0) {
    const iri = queue.shift()
    if (attempted.has(iri)) {
      continue
    }
    attempted.add(iri)
    let grant: GrantData
    try {
      grant = await getAccessGrant(transport, iri)
    } catch {
      continue
    }
    bodies.set(iri, grant)
    for (const child of grant.hasInheritingGrant ?? []) {
      if (typeof child === 'string' && !attempted.has(child)) {
        queue.push(child)
      }
    }
  }
  return [...bodies.values()]
}

export async function deleteAccessGrants(payload: {
  webId: SocialAgentId
  grants: Array<GrantId>
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  for (const grant of payload.grants) {
    const head = await session.fetch(grant.id, { method: 'HEAD' })
    const acrId = head.ok ? getAcl(head.headers.get('link')) : undefined
    if (acrId) {
      const acrResponse = await session.fetch(acrId, { method: 'DELETE' })
      if (!acrResponse.ok && acrResponse.status !== 404) {
        throw new Error(`failed to delete grant ACR: ${acrResponse.status}`)
      }
    }
    const response = await session.fetch(grant.id, { method: 'DELETE' })
    if (!response.ok && response.status !== 404) {
      throw new Error(`failed to delete grant: ${response.status}`)
    }
  }
}

export async function revokeGrantClosure(payload: {
  webId: SocialAgentId
  grants: Array<GrantId>
}): Promise<Array<string>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const registryGrants = await getRegistryGrants(transport, session.registrySet.hasGrantRegistry.id)
  const closure = invalidGrantsAfterRemoval(
    registryGrants,
    payload.grants.map((grant) => grant.id)
  )
  await deleteAccessGrants({
    webId: payload.webId,
    grants: closure.map((grant) => ({ id: grant.id, type: grant.type ?? [LWS.AccessGrant] })),
  })
  return closure.map((grant) => grant.id)
}

export async function getRegistryGrantsForGrantee(payload: {
  webId: SocialAgentId
  grantee: AgentId
}): Promise<Array<GrantId>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const grants = await getRegistryGrants(transport, session.registrySet.hasGrantRegistry.id)
  return grants
    .filter((grant) => grantGrantee(grant) === payload.grantee.id)
    .map((grant) => ({ id: grant.id, type: grant.type ?? [LWS.AccessGrant] }))
}

export async function resolveGranteeKind(payload: {
  webId: SocialAgentId
  grantee: string
}): Promise<AgentOrRoleId> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  return session.typeGrantee(payload.grantee)
}

export async function checkEquivalence(payload: CheckEquivalenceInput): Promise<EquivalenceResult> {
  const existingGrants = await getExistingGrantBodies({
    webId: payload.webId,
    grants: payload.existing,
  })
  const existingTrees = grantTrees(existingGrants)
  const sourceExisting = existingTrees.filter(
    (tree) => grantDataOwner(tree.grant) === payload.webId.id
  )
  const ownGrantIds = payload.ownGrantIds ? new Set(payload.ownGrantIds) : undefined
  const delegatedExisting = existingTrees.filter(
    (tree) =>
      grantDataOwner(tree.grant) !== payload.webId.id &&
      (!ownGrantIds || (tree.grant.id !== undefined && ownGrantIds.has(tree.grant.id)))
  )

  const reusedSourceIds: Array<string> = []
  const reusedDelegatedIndexes: Array<number> = []
  const reusedExisting = new Map<string, GrantId>()
  const rememberExisting = (pairs: ReturnType<typeof pairTrees>) => {
    for (const pair of pairs) {
      for (const node of pair.nodes) {
        if (node.existing.id) {
          reusedExisting.set(node.existing.id, {
            id: node.existing.id,
            type: node.existing.type,
          })
        }
      }
    }
  }

  const sourcePairs = pairTrees(grantTrees(payload.generated.sourceGrants), sourceExisting)
  for (const pair of sourcePairs) {
    for (const node of pair.nodes) {
      if (node.generated.id) {
        reusedSourceIds.push(node.generated.id)
      }
    }
  }
  rememberExisting(sourcePairs)

  const delegatedTrees = delegatedGrantTrees(payload.generated.delegatedGrants)
  const delegatedIndexByTree = new Map(delegatedTrees.map((tree, index) => [tree, index] as const))
  const delegatedPairs = pairTrees(delegatedTrees, delegatedExisting)
  for (const pair of delegatedPairs) {
    const index = delegatedIndexByTree.get(pair.generated)
    if (index !== undefined) {
      reusedDelegatedIndexes.push(index)
    }
  }
  rememberExisting(delegatedPairs)

  return {
    reusedSourceIds,
    reusedDelegatedIndexes,
    reusedExisting: [...reusedExisting.values()],
  }
}

export async function deleteAuthorizations(payload: {
  webId: SocialAgentId
  authorizations: Array<DataAuthorizationId>
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  for (const authorization of payload.authorizations) {
    const response = await session.fetch(authorization.id, { method: 'DELETE' })
    if (!response.ok && response.status !== 404) {
      throw new Error(`failed to delete data authorization: ${response.status}`)
    }
  }
}

export async function storeAccessGrant(
  payload: FinalGrantData & { registryOwner?: string }
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.registryOwner ?? grantDataOwner(payload))

  await session.createIdentifierResource(
    session.registrySet.hasGrantRegistry.id,
    payload.id,
    false,
    toJsonLd(payload)
  )
}

export async function createAcr(
  payload: FinalGrantData & { registryOwner?: string }
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.registryOwner ?? grantDataOwner(payload))
  const grantee = grantGrantee(payload) ?? ''
  let uasId
  try {
    uasId = await discoverAuthorizationAgent(grantee, fetch)
  } catch {
    uasId = undefined
  }
  let grantor
  let peer
  let client
  if (grantAssigner(payload) !== grantDataOwner(payload)) {
    grantor = {
      agent: grantAssigner(payload),
      client: await discoverAuthorizationAgent(grantAssigner(payload), fetch),
    }
  }
  if (uasId) {
    if (grantee === grantDataOwner(payload)) {
      throw new Error('no self granting: the grantee is the data owner')
    }

    peer = {
      agent: grantee,
      client: uasId,
    }
  } else {
    client = {
      agent: grantAssigner(payload),
      client: grantee,
    }
  }
  if (!peer && !client) {
    throw new Error('peer or client are required')
  }
  const headResponse = await session.fetch(payload.id, {
    method: 'HEAD',
  })
  const acrId = getAcl(headResponse.headers.get('link'))
  if (!acrId) {
    throw new Error(`no acl link on grant: ${payload.id}`)
  }
  await putJsonLd(
    acrId,
    session.fetch,
    accessGrantAcrJsonLd({
      acr: acrId,
      resource: payload.id,
      owner: {
        agent: session.webId,
        client: session.agentId,
      },
      grantor,
      peer,
      client,
    })
  )
}

export interface ReplaceAccessGrantsOnRegistrationInput {
  webId: SocialAgentId
  grantee: AgentId
  grants: Array<GrantId>
}

export async function replaceAccessGrantsOnRegistration(
  payload: ReplaceAccessGrantsOnRegistrationInput
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const agentRegistration = await session.findRegistration(payload.grantee.id)
  if (!agentRegistration) {
    throw new Error('agent registration for the grantee does not exist')
  }
  await replaceAccessGrants(
    agentRegistration,
    session.fetch,
    payload.grants.map((grant) => grant.id)
  )
}

export interface StoreAuthorizationGrantedInput {
  webId: SocialAgentId
  dataAuthorizations: Array<FinalDataAuthorizationData>
}

export async function storeAuthorizationGranted(
  payload: StoreAuthorizationGrantedInput
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  await storeDataAuthorizations(
    payload.dataAuthorizations,
    session.registrySet.hasAuthorizationRegistry,
    {
      fetch: session.fetch,
      randomUUID: session.randomUUID,
      identifierStrategies: session.identifierStrategies,
    }
  )
}

export interface AuthorizationGrantedObjectInput {
  webId: SocialAgentId
  object: AuthorizationGranted['object']
}

export interface ProcessGranteeAuthorizationInput {
  webId: SocialAgentId
  dataAuthorizations: AuthorizationGranted['object']
}

export function groupAuthorizationDataAuthorizations(
  object: AuthorizationGranted['object']
): Array<AuthorizationGranted['object']> {
  const byGrantee = new Map<string, Array<DataAuthorizationData>>()
  for (const dataAuthorization of object) {
    const group = byGrantee.get(dataAuthorization.grantee) ?? []
    group.push(dataAuthorization)
    byGrantee.set(dataAuthorization.grantee, group)
  }
  return [...byGrantee.values()]
}

export async function resolveAuthorizationGrantee(
  payload: AuthorizationGrantedObjectInput
): Promise<AgentOrRoleId | undefined> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const granteeIri = payload.object[0]?.grantee
  if (!granteeIri) {
    return undefined
  }
  try {
    return await session.typeGrantee(granteeIri)
  } catch {
    const doc = await loadClientIdDocument(granteeIri, session.fetch).catch(() => undefined)
    const hasClientDocument =
      doc?.clientName !== undefined ||
      doc?.hasAccessNeedGroup !== undefined ||
      doc?.callbackEndpoint !== undefined
    if (!hasClientDocument) {
      throw new Error(`grantee is neither a registered agent nor an application: ${granteeIri}`)
    }
    await ensureApplicationRegistration(
      session.registrySet.hasApplicationRegistry,
      {
        fetch: session.fetch,
        randomUUID: session.randomUUID,
        identifierStrategies: session.identifierStrategies,
      },
      localSparqlTransport(session.sparqlEndpoint),
      { agent: payload.webId.id, client: session.agentId },
      granteeIri
    )
    return session.typeGrantee(granteeIri)
  }
}

export interface GetPendingActivitiesInput {
  webId: SocialAgentId
}

export async function getPendingActivities(
  payload: GetPendingActivitiesInput
): Promise<Array<ActivityData>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registry = session.registrySet.hasActivityRegistry
  if (!registry) {
    return []
  }
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const [iris, completions] = await Promise.all([
    ActivityRegistry.getActivityIris(registry, transport),
    ActivityRegistry.getActivityCompletions(registry, transport),
  ])
  const completionIris = new Set(completions.map((completion) => completion.completion))
  const completedTargets = new Set(
    completions
      .map((completion) => completion.target)
      .filter((target): target is string => target !== undefined)
  )
  const workItems: Array<ActivityData> = []
  for (const iri of iris) {
    if (completionIris.has(iri) || completedTargets.has(iri)) {
      continue
    }
    workItems.push(await ActivityRegistry.getActivity(transport, iri))
  }
  return workItems
}

export interface DelegatedGrantsConsumerInput {
  webId: SocialAgentId
  peerId: SocialAgentId
  forceSync?: boolean
}

export async function getPendingDelegatedGrantsUpdates(
  payload: DelegatedGrantsConsumerInput
): Promise<Array<ActivityData>> {
  const pending = await getPendingActivities({ webId: payload.webId })
  return pending.filter(
    (activity) =>
      isActivityClass(activity, 'DelegatedGrantsUpdated') &&
      (activity as DelegatedGrantsUpdated).target === payload.peerId.id
  )
}

export interface MarkActivitiesDoneInput {
  webId: SocialAgentId
  activities: Array<{ id: string }>
}

export async function markActivitiesDone(payload: MarkActivitiesDoneInput): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registry = session.registrySet.hasActivityRegistry
  if (!registry) {
    return
  }
  for (const activity of payload.activities) {
    await ActivityRegistry.createCompletion(
      registry,
      {
        fetch: session.fetch,
        randomUUID: session.randomUUID,
        identifierStrategies: session.identifierStrategies,
      },
      activity.id
    )
  }
}
