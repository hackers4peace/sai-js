import {
  AdminAuthorization,
  RegistrySet,
  WebIdProfile,
  dataModelContext,
  grantAssigner,
  grantDataOwner,
  grantGrantee,
} from '@janeirodigital/interop-data-model'
import type {
  AdminAuthorizationData,
  AgentId,
  AgentOrRoleId,
  ApplicationRegistrationData,
  AuthorizationRegistryData,
  DataAuthorizationData,
  DataAuthorizationId,
  DataInstanceData,
  DataRegistrationData,
  FinalDataAuthorizationData,
  GeneratedGrants,
  RegistrySetData,
  RoleData,
  ShareDataInstanceStructure,
  SocialAgentRegistrationData,
  WebIdProfileData,
} from '@janeirodigital/interop-data-model'
export type { ShareDataInstanceStructure } from '@janeirodigital/interop-data-model'
const loadRegistrySet = loader(RegistrySet.fromJsonLd)
const loadWebIdProfile = loader(WebIdProfile.fromJsonLd)
import {
  INTEROP,
  CachingIdentifierStrategyResolver,
  addStatement,
  createResource,
  discoverAgentRegistration,
  discoverAuthorizationAgent,
  getRegistrySetIri,
  mintResource,
  loader,
  replaceStatement,
  withContext,
} from '@janeirodigital/interop-utils'
import type { WhatwgFetch, IdentifierStrategyResolver } from '@janeirodigital/interop-utils'

import {
  accessForResource,
  generateAuthorization,
  generateDataAuthorizations,
  scopeFacts,
} from './authorization.ts'
import type {
  AccessAuthorizationStructure,
  AgentWithAccess,
  DataInstanceFacts,
  GrantedAuthorization,
  NestedDataAuthorizationData,
  WhoHasAccess,
} from './authorization.ts'
import { loadDataInstance } from './data-instance.ts'
import { invalidGrantsAfterRemoval } from './grant-chain.ts'
import { generateGrantsForAuthorization } from './grant-generation.ts'
import { RevocationError } from './revocation.ts'
import {
  findAdminAuthorization as findAdminAuthorizationFromSparql,
  findApplicationRegistration as findApplicationRegistrationFromSparql,
  findAuthorizationsForGrantee,
  findSocialAgentInvitation as findInvitationFromSparql,
  findSocialAgentRegistration as findRegistrationFromSparql,
  getAdminAuthorizations as getAdminAuthorizationsFromSparql,
  getApplicationRegistration,
  getDataAuthorization as getDataAuthorizationFromSparql,
  getDataRegistration as getDataRegistrationFromSparql,
  getGrantsAuthority,
  getRegistryGrants,
  getSocialAgentRegistration as getRegistrationFromSparql,
  getRole as getRoleFromSparql,
  listContained,
  localSparqlTransport,
} from './sparql.ts'
import type { SparqlTransport } from './sparql.ts'
interface AuthorizationAgentDependencies {
  fetch: WhatwgFetch
  randomUUID: () => string
  sparqlEndpoint: string
  sparqlEndpoints?: Map<string, string>
}

export type { AgentWithAccess, RoleWithAccess, WhoHasAccess } from './authorization.ts'

export interface RoleUsage {
  usedAsGrantee: boolean
  affectedGrantees: Array<AgentOrRoleId>
  authorizations: Array<DataAuthorizationId>
}

export interface RevokedGrant {
  iri: string
  dataOwner: string
  grantedBy: string
  grantee: string
}

export async function revokeGrantsClosure(
  transport: SparqlTransport,
  grantRegistryIri: string,
  grants: Array<string>,
  requesterWebId?: string
): Promise<Array<RevokedGrant>> {
  const loaded = await getGrantsAuthority(transport, grants)
  if (loaded.size === 0) {
    return []
  }

  const dataOwners = new Set([...loaded.values()].map((grant) => grant.dataOwner))
  if (dataOwners.size > 1) {
    throw new RevocationError('mixed-owner', grants, 'all grants must have the same dataOwner')
  }

  const registryGrants = await getRegistryGrants(transport, grantRegistryIri)
  const registryGrantIris = new Set(registryGrants.map((grant) => grant.id))
  const foreign = [...loaded.keys()].filter((iri) => !registryGrantIris.has(iri))
  if (foreign.length > 0) {
    throw new RevocationError(
      'wrong-data-owner',
      foreign,
      `grants do not belong to the targeted grant registry ${grantRegistryIri}`
    )
  }

  for (const [iri, grant] of loaded) {
    const isGrantor = requesterWebId === grant.grantedBy
    const isDataOwner = requesterWebId === grant.dataOwner
    if (!isGrantor && !isDataOwner) {
      throw new RevocationError(
        'unauthorized',
        [iri],
        'requester is neither grantor nor the data owner'
      )
    }
  }

  const invalid = invalidGrantsAfterRemoval(registryGrants, [...loaded.keys()])

  const closure = new Map<string, RevokedGrant>()
  for (const grant of invalid) {
    if (!grant.id) {
      continue
    }
    closure.set(grant.id, {
      iri: grant.id,
      dataOwner: grantDataOwner(grant),
      grantedBy: grantAssigner(grant),
      grantee: grantGrantee(grant) ?? '',
    })
  }
  return [...closure.values()]
}

async function readRoles(
  transport: SparqlTransport,
  registrySet: RegistrySetData
): Promise<Array<RoleData>> {
  const roleRegistry = registrySet.hasRoleRegistry?.id
  if (!roleRegistry) {
    return []
  }
  const iris = await listContained(transport, roleRegistry)
  const roles = await Promise.all(iris.map((iri) => getRoleFromSparql(transport, iri)))
  return roles.filter((role): role is RoleData => Boolean(role))
}

export type ShareContextFacts = {
  dataInstance: DataInstanceFacts
  agentsWithAccess: Iterable<string>
  registrations?: ReadonlyMap<string, DataRegistrationData>
}

export class AuthorizationAgent {
  fetch: WhatwgFetch

  randomUUID: () => string

  identifierStrategies: IdentifierStrategyResolver

  sparqlEndpoint: string

  sparqlEndpoints: Map<string, string>

  webIdProfile!: WebIdProfileData

  registrySet!: RegistrySetData

  registrySets: Map<string, RegistrySetData> = new Map()

  webId: string

  agentId: string

  registrySetId?: string

  constructor(
    webId: string,
    agentId: string,
    dependencies: AuthorizationAgentDependencies,
    registrySetId?: string
  ) {
    this.webId = webId
    this.agentId = agentId
    this.registrySetId = registrySetId
    this.fetch = dependencies.fetch
    this.randomUUID = dependencies.randomUUID
    this.identifierStrategies = new CachingIdentifierStrategyResolver(this.fetch, this.randomUUID)
    this.sparqlEndpoint = dependencies.sparqlEndpoint
    this.sparqlEndpoints = dependencies.sparqlEndpoints ?? new Map()
  }

  public async mintIdentifier(parent: string, isContainer = false): Promise<string> {
    return mintResource(
      parent,
      {
        fetch: this.fetch,
        randomUUID: this.randomUUID,
        identifierStrategies: this.identifierStrategies,
      },
      isContainer
    )
  }

  public async createIdentifierResource(
    parent: string,
    identifier: string,
    isContainer = false,
    body?: unknown
  ): Promise<string> {
    return createResource(
      parent,
      identifier,
      { fetch: this.fetch, identifierStrategies: this.identifierStrategies },
      isContainer,
      body
    )
  }

  public resolveEndpoint(iri: string): string | undefined {
    let best: string | undefined
    for (const podUrl of this.sparqlEndpoints.keys()) {
      if ((iri === podUrl || iri.startsWith(podUrl)) && (!best || podUrl.length > best.length)) {
        best = podUrl
      }
    }
    return best ? this.sparqlEndpoints.get(best) : undefined
  }

  public sparqlTransportFor(iri: string): SparqlTransport {
    const endpoint = this.resolveEndpoint(iri)
    if (!endpoint) {
      throw new Error(`session is not allowed to read ${iri}`)
    }
    return localSparqlTransport(endpoint)
  }

  public async findApplicationRegistration(iri: string, registrySet?: RegistrySetData) {
    return findApplicationRegistrationFromSparql(
      localSparqlTransport(this.sparqlEndpoint),
      (registrySet ?? this.registrySet).hasApplicationRegistry.id,
      iri
    )
  }

  public async findSocialAgentRegistration(registeredAgent: string, registrySet?: RegistrySetData) {
    return findRegistrationFromSparql(
      localSparqlTransport(this.sparqlEndpoint),
      (registrySet ?? this.registrySet).hasSocialAgentRegistry.id,
      registeredAgent
    )
  }

  public async findRegistration(
    iri: string,
    registrySet: RegistrySetData = this.registrySet
  ): Promise<ApplicationRegistrationData | SocialAgentRegistrationData | undefined> {
    return (
      (await this.findApplicationRegistration(iri, registrySet)) ??
      (await this.findSocialAgentRegistration(iri, registrySet))
    )
  }

  public async findRole(iri: string): Promise<RoleData | undefined> {
    return getRoleFromSparql(localSparqlTransport(this.sparqlEndpoint), iri)
  }

  public async findSocialAgentInvitation(capabilityUrl: string) {
    return findInvitationFromSparql(
      localSparqlTransport(this.sparqlEndpoint),
      this.registrySet.hasInvitationRegistry.id,
      capabilityUrl
    )
  }

  public async findDataRegistration(
    dataRegistryIri: string,
    shapeTree: string
  ): Promise<DataRegistrationData | undefined> {
    const transport = localSparqlTransport(
      this.resolveEndpoint(dataRegistryIri) ?? this.sparqlEndpoint
    )
    let dataRegistration: DataRegistrationData | undefined
    for (const iri of await listContained(transport, dataRegistryIri)) {
      const registration = await getDataRegistrationFromSparql(transport, iri)
      if (registration.registeredShapeTree === shapeTree) {
        dataRegistration = registration
        break
      }
    }
    return dataRegistration
  }

  private async loadDataInstance(id: string, descriptionLang?: string): Promise<DataInstanceData> {
    return loadDataInstance(id, this.fetch, undefined, descriptionLang)
  }

  private async bootstrap(): Promise<void> {
    this.webIdProfile = await loadWebIdProfile(this.webId, this.fetch)
    if (this.registrySetId) {
      this.registrySet = await loadRegistrySet(this.registrySetId, this.fetch)
    }
  }

  public async getRegistrySet(webId: string): Promise<RegistrySetData> {
    if (webId === this.webId) {
      return this.registrySet
    }
    const cached = this.registrySets.get(webId)
    if (cached) {
      return cached
    }
    const authorizationAgentIri = await discoverAuthorizationAgent(webId, this.fetch)
    if (!authorizationAgentIri) {
      throw new Error(`cannot discover authorization agent for ${webId}`)
    }
    const response = await this.fetch(authorizationAgentIri, { method: 'HEAD' })
    if (!response.ok) {
      throw new Error(`failed to fetch authorization agent for ${webId}: ${response.status}`)
    }
    const registrySetId = getRegistrySetIri(response.headers.get('Link') ?? '')
    if (!registrySetId) {
      throw new Error(`${webId} does not expose a registry set to this agent`)
    }
    const registrySet = await loadRegistrySet(registrySetId, this.fetch)
    this.registrySets.set(webId, registrySet)
    return registrySet
  }

  public static async build(
    webId: string,
    agentId: string,
    registrySetId: string,
    dependencies: AuthorizationAgentDependencies
  ): Promise<AuthorizationAgent> {
    const instance = new AuthorizationAgent(webId, agentId, dependencies, registrySetId)
    await instance.bootstrap()
    return instance
  }

  public async recordAccessAuthorization(
    authorization: AccessAuthorizationStructure,
    extendIfExists = false
  ): Promise<Array<FinalDataAuthorizationData>> {
    return generateAuthorization(
      authorization,
      this.webId,
      this.registrySet.hasAuthorizationRegistry,
      {
        fetch: this.fetch,
        randomUUID: this.randomUUID,
        identifierStrategies: this.identifierStrategies,
      },
      extendIfExists,
      this.sparqlEndpoint
    )
  }

  public async findAffectedGrantees(
    peerId: string,
    roleId?: string
  ): Promise<Array<AgentOrRoleId>> {
    const transport = localSparqlTransport(this.sparqlEndpoint)
    const iris = await listContained(transport, this.registrySet.hasAuthorizationRegistry.id)
    const dataAuthorizations = (
      await Promise.all(iris.map((iri) => getDataAuthorizationFromSparql(transport, iri)))
    ).filter((dataAuthorization) => {
      if (!dataAuthorization.type.includes(INTEROP.DataAuthorization)) {
        return false
      }
      if (dataAuthorization.grantee === peerId) {
        return false
      }
      return (
        dataAuthorization.dataOwner === peerId ||
        (!roleId && dataAuthorization.scopeOfAuthorization === INTEROP.All)
      )
    })
    const grantees: Array<AgentOrRoleId> = []
    const seen = new Set<string>()
    for (const dataAuthorization of dataAuthorizations) {
      const grantee = dataAuthorization.grantee
      if (seen.has(grantee)) {
        continue
      }
      seen.add(grantee)
      grantees.push(await this.typeGrantee(grantee))
    }
    return grantees
  }

  public async findRoleUsage(roleId: string): Promise<RoleUsage> {
    const transport = localSparqlTransport(this.sparqlEndpoint)
    let usedAsGrantee = false
    const affectedGrantees: Array<AgentOrRoleId> = []
    const authorizations: Array<DataAuthorizationId> = []
    const seenAuthorizations = new Set<string>()
    const seenGrantees = new Set<string>()
    const iris = await listContained(transport, this.registrySet.hasAuthorizationRegistry.id)
    const dataAuthorizations = await Promise.all(
      iris.map((iri) => getDataAuthorizationFromSparql(transport, iri))
    )
    for (const dataAuthorization of dataAuthorizations) {
      if (!dataAuthorization.type.includes(INTEROP.DataAuthorization)) {
        continue
      }
      const grantee = dataAuthorization.grantee
      const isGranteeMatch = grantee === roleId
      const isDataOwnerMatch = dataAuthorization.dataOwner === roleId && grantee !== roleId
      if (!isGranteeMatch && !isDataOwnerMatch) {
        continue
      }
      if (!seenAuthorizations.has(dataAuthorization.id!)) {
        seenAuthorizations.add(dataAuthorization.id!)
        authorizations.push({ id: dataAuthorization.id, type: dataAuthorization.type })
      }
      if (isGranteeMatch) {
        usedAsGrantee = true
      }
      if (isDataOwnerMatch && !seenGrantees.has(grantee)) {
        seenGrantees.add(grantee)
        affectedGrantees.push(await this.typeGrantee(grantee))
      }
    }
    return { usedAsGrantee, affectedGrantees, authorizations }
  }

  public async getGrantees(grantee: AgentOrRoleId): Promise<Array<AgentId>> {
    if (grantee.type.includes(INTEROP.Role)) {
      const role = await this.findRole(grantee.id)
      if (!role) {
        throw new Error(`role not found: ${grantee.id}`)
      }
      return (role.members ?? []).map((member) => ({ id: member, type: [INTEROP.SocialAgent] }))
    }
    return [grantee]
  }

  private agentIdFromRegistration(
    registration: ApplicationRegistrationData | SocialAgentRegistrationData
  ): AgentId {
    return {
      id: registration.registeredAgent,
      type: registration.type.includes(INTEROP.ApplicationRegistration)
        ? [INTEROP.Application]
        : [INTEROP.SocialAgent],
    }
  }

  public async typeGrantee(iri: string): Promise<AgentOrRoleId> {
    const transport = localSparqlTransport(this.sparqlEndpoint)
    const socialIris = await listContained(transport, this.registrySet.hasSocialAgentRegistry.id)
    for (const registrationIri of socialIris) {
      const registration = await getRegistrationFromSparql(transport, registrationIri)
      if (registration.registeredAgent === iri) {
        return this.agentIdFromRegistration(registration)
      }
    }
    const applicationIris = await listContained(
      transport,
      this.registrySet.hasApplicationRegistry.id
    )
    for (const registrationIri of applicationIris) {
      const registration = await getApplicationRegistration(transport, registrationIri)
      if (registration.registeredAgent === iri) {
        return this.agentIdFromRegistration(registration)
      }
    }
    const role = await this.findRole(iri)
    if (role) {
      return { id: iri, type: [INTEROP.Role] }
    }
    throw new Error('agent or role registration for the grantee does not exist')
  }

  public async revokeGrants(
    grants: Array<string>,
    requesterWebId?: string
  ): Promise<Array<RevokedGrant>> {
    return revokeGrantsClosure(
      localSparqlTransport(this.sparqlEndpoint),
      this.registrySet.hasGrantRegistry.id,
      grants,
      requesterWebId
    )
  }

  public async generateAccessGrants(
    dataAuthorizationIris: Array<string>,
    grantee: string
  ): Promise<GeneratedGrants> {
    const transport = localSparqlTransport(this.sparqlEndpoint)
    const dataAuthorizations = await Promise.all(
      dataAuthorizationIris.map((iri) => getDataAuthorizationFromSparql(transport, iri))
    )
    const dataPodEndpoints = new Map(
      [...this.sparqlEndpoints].filter(([podUrl]) => podUrl !== this.registrySetId)
    )
    return generateGrantsForAuthorization(
      dataAuthorizations,
      this.registrySet,
      grantee,
      {
        fetch: this.fetch,
        randomUUID: this.randomUUID,
        identifierStrategies: this.identifierStrategies,
      },
      transport,
      dataPodEndpoints.size ? dataPodEndpoints : undefined
    )
  }

  public async recordAdminAuthorization(
    adminAuthorization: Pick<
      AdminAuthorizationData,
      'grantee' | 'grantedBy' | 'scopeOfAuthorization'
    >,
    registry: AuthorizationRegistryData = this.registrySet.hasAuthorizationRegistry
  ): Promise<AdminAuthorizationData> {
    const deps = {
      fetch: this.fetch,
      randomUUID: this.randomUUID,
      identifierStrategies: this.identifierStrategies,
    }
    const iri = await mintResource(registry.id, deps)
    const data: AdminAuthorizationData = {
      id: iri,
      type: [INTEROP.AdminAuthorization],
      ...adminAuthorization,
    }
    await createResource(registry.id, iri, deps, false, AdminAuthorization.toJsonLd(data))
    return data
  }

  public async adminAuthorizations(
    registry: AuthorizationRegistryData = this.registrySet.hasAuthorizationRegistry
  ): Promise<Array<AdminAuthorizationData>> {
    return getAdminAuthorizationsFromSparql(localSparqlTransport(this.sparqlEndpoint), registry.id)
  }

  public async findAdminAuthorization(
    grantee: string,
    registry: AuthorizationRegistryData = this.registrySet.hasAuthorizationRegistry
  ): Promise<AdminAuthorizationData | undefined> {
    return findAdminAuthorizationFromSparql(
      localSparqlTransport(this.sparqlEndpoint),
      registry.id,
      grantee
    )
  }

  public async deleteAdminAuthorization(id: string): Promise<void> {
    const response = await this.fetch(id, { method: 'DELETE' })
    if (!response.ok) {
      throw new Error(`failed to delete admin authorization: ${response.status}`)
    }
  }

  public async discoverReciprocal(data: SocialAgentRegistrationData): Promise<string | null> {
    const authrizationAgentIri = await discoverAuthorizationAgent(data.registeredAgent, this.fetch)
    if (!authrizationAgentIri) {
      return null
    }
    return (await discoverAgentRegistration(authrizationAgentIri, this.fetch)) ?? null
  }

  public async discoverAndUpdateReciprocal(data: SocialAgentRegistrationData): Promise<void> {
    const reciprocalRegistrationIri = await this.discoverReciprocal(data)
    if (!reciprocalRegistrationIri) {
      return
    }
    const doc = withContext(dataModelContext, {
      id: data.id,
      reciprocalRegistration: reciprocalRegistrationIri,
    })
    if (data.reciprocalRegistration) {
      const priorDoc = withContext(dataModelContext, {
        id: data.id,
        reciprocalRegistration: data.reciprocalRegistration,
      })
      await replaceStatement(data.id, this.fetch, priorDoc, doc)
    } else {
      await addStatement(data.id, this.fetch, doc)
    }
    data.reciprocalRegistration = reciprocalRegistrationIri
  }

  public async findAuthorizationsForAgent(peerId: string): Promise<Array<DataAuthorizationData>> {
    return findAuthorizationsForGrantee(
      localSparqlTransport(this.sparqlEndpoint),
      this.registrySet,
      peerId
    )
  }

  public async findSocialAgentsWithAccess(
    dataInstanceIri: string,
    ownerWebId = this.webId,
    registrySet = this.registrySet
  ): Promise<Array<AgentWithAccess>> {
    const access = await this.findWhoHasAccess(dataInstanceIri, ownerWebId, registrySet)
    const registered = await this.registeredSocialAgents(registrySet)
    return access.agents.filter(({ agent }) => registered.has(agent))
  }

  public async findWhoHasAccess(
    dataInstanceIri: string,
    ownerWebId = this.webId,
    registrySet = this.registrySet
  ): Promise<WhoHasAccess> {
    const dataInstance = await this.loadDataInstance(dataInstanceIri)
    const transport = localSparqlTransport(this.sparqlEndpoint)
    const iris = await listContained(transport, registrySet.hasAuthorizationRegistry.id)
    const authorizations = await Promise.all(
      iris.map((iri) => getDataAuthorizationFromSparql(transport, iri))
    )
    const roles = await readRoles(transport, registrySet)
    return accessForResource(
      authorizations,
      dataInstance,
      ownerWebId,
      scopeFacts(roles, authorizations)
    )
  }

  public async findAgentsWithAccess(
    dataInstanceIri: string,
    ownerWebId = this.webId,
    registrySet = this.registrySet
  ): Promise<Array<AgentWithAccess>> {
    return (await this.findWhoHasAccess(dataInstanceIri, ownerWebId, registrySet)).agents
  }

  private async registeredSocialAgents(registrySet = this.registrySet): Promise<Set<string>> {
    const transport = localSparqlTransport(this.sparqlEndpoint)
    const iris = await listContained(transport, registrySet.hasSocialAgentRegistry.id)
    const registrations = await Promise.all(
      iris.map((iri) => getRegistrationFromSparql(transport, iri))
    )
    return new Set(registrations.map((registration) => registration.registeredAgent))
  }

  private async agentsWithAccessTo(
    dataInstanceIri: string,
    ownerWebId: string,
    registrySet: RegistrySetData
  ): Promise<Set<string>> {
    const access = await this.findWhoHasAccess(dataInstanceIri, ownerWebId, registrySet)
    const registered = await this.registeredSocialAgents(registrySet)
    return new Set([
      ...access.agents.filter(({ agent }) => registered.has(agent)).map(({ agent }) => agent),
      ...access.roles.flatMap(({ members }) => members),
    ])
  }

  private async formatAuthorization(
    agent: string,
    dataInstance: DataInstanceFacts,
    details: ShareDataInstanceStructure,
    ownerWebId: string,
    facts?: ShareContextFacts
  ): Promise<GrantedAuthorization> {
    const dataAuthorization: NestedDataAuthorizationData = {
      type: [INTEROP.DataAuthorization],
      grantee: agent,
      grantedBy: ownerWebId,
      registeredShapeTree: dataInstance.dataRegistration!.registeredShapeTree,
      scopeOfAuthorization: INTEROP.SelectedFromRegistry,
      dataOwner: ownerWebId,
      hasDataRegistration: dataInstance.dataRegistration!.id,
      accessMode: details.accessMode,
      hasDataInstance: [dataInstance.id],
      children: await Promise.all(
        details.children.map(async (child) => {
          let dataRegistration: DataRegistrationData | undefined
          if (facts) {
            dataRegistration = facts.registrations?.get(child.shapeTree)
          } else {
            const dataRegistryIri = dataInstance.dataRegistration!.partOf
            if (!dataRegistryIri) {
              throw new Error(
                `data registration ${dataInstance.dataRegistration!.id} has no containing data registry (lws:partOf)`
              )
            }
            dataRegistration = await this.findDataRegistration(dataRegistryIri, child.shapeTree)
          }
          if (!dataRegistration) {
            throw new Error(`no data registration for shape tree ${child.shapeTree}`)
          }
          return {
            type: [INTEROP.DataAuthorization],
            grantee: agent,
            grantedBy: ownerWebId,
            registeredShapeTree: child.shapeTree,
            scopeOfAuthorization: INTEROP.Inherited,
            dataOwner: ownerWebId,
            hasDataRegistration: dataRegistration.id,
            accessMode: child.accessMode,
          }
        })
      ),
    }

    return {
      grantee: agent,
      granted: true,
      dataAuthorizations: [dataAuthorization],
    }
  }

  public async shareDataInstance(
    details: ShareDataInstanceStructure,
    ownerWebId?: string
  ): Promise<Array<FinalDataAuthorizationData>> {
    const owner = ownerWebId ?? this.webId
    const requestedAgents = details.agents.filter((agent) => agent !== owner)
    const agentsWithAccess = await this.agentsWithAccessTo(
      details.resource,
      owner,
      this.registrySet
    )
    const agents = requestedAgents.filter((agent) => !agentsWithAccess.has(agent))

    const dataInstance = await this.loadDataInstance(details.resource)
    const authorizations = await Promise.all(
      agents.map(async (agent) => {
        const authorization = await this.formatAuthorization(agent, dataInstance, details, owner)
        return this.recordAccessAuthorization(authorization, true)
      })
    )
    return authorizations.flat()
  }

  public async buildShareDataAuthorizations(
    details: ShareDataInstanceStructure,
    ownerWebId: string,
    registrySet: RegistrySetData = this.registrySet,
    facts?: ShareContextFacts
  ): Promise<Array<FinalDataAuthorizationData>> {
    const requestedAgents = details.agents.filter((agent) => agent !== ownerWebId)
    const agentsWithAccess = facts
      ? new Set(facts.agentsWithAccess)
      : await this.agentsWithAccessTo(details.resource, ownerWebId, registrySet)
    const agents = requestedAgents.filter((agent) => !agentsWithAccess.has(agent))

    const dataInstance = facts?.dataInstance ?? (await this.loadDataInstance(details.resource))
    const builds = await Promise.all(
      agents.map(async (agent) => {
        const authorization = await this.formatAuthorization(
          agent,
          dataInstance,
          details,
          ownerWebId,
          facts
        )
        return generateDataAuthorizations(
          authorization.dataAuthorizations ?? [],
          ownerWebId,
          registrySet.hasAuthorizationRegistry,
          {
            fetch: this.fetch,
            randomUUID: this.randomUUID,
            identifierStrategies: this.identifierStrategies,
          }
        )
      })
    )
    return builds.flat()
  }
}
