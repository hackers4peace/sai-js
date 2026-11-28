import {
  ShapeTree,
  childIris,
  frameDataInstance,
  grantAccess,
  grantAccessModes,
  grantDataInstances,
  grantDataOwner,
  grantRegistration,
  grantShapeTree,
  grantStorage,
} from '@janeirodigital/interop-data-model'
import type {
  DataAuthorizationData,
  DataRegistrationData,
  FinalGrantData,
  GeneratedGrants,
  GrantData,
  RegistrySetData,
  SocialAgentRegistrationData,
} from '@janeirodigital/interop-data-model'
const loadShapeTree = loader(ShapeTree.fromJsonLd)

import {
  CONTEXT,
  INTEROP,
  asAccessModeTerm,
  asScopeTerm,
  mintResource,
  loader,
  requireLwsStorageRoot,
} from '@janeirodigital/interop-utils'
import type { ScopeOfGrantTerm, WhatwgFetch } from '@janeirodigital/interop-utils'

import {
  findInheritingAuthorizations,
  getDataAuthorization,
  getAccessGrant,
  getDataRegistration,
  getRole,
  getSocialAgentRegistration,
  listContained,
  localSparqlTransport,
  presentGraphs,
} from './sparql.ts'
import type { SparqlTransport } from './sparql.ts'
import type { DataModelDependencies } from './types.ts'

export async function* dataInstanceIrisForGrant(
  grant: GrantData,
  transport: SparqlTransport,
  fetch: WhatwgFetch
): AsyncIterable<string> {
  switch (asScopeTerm(grant.scopeOfGrant)) {
    case CONTEXT.AllFromRegistry: {
      const registration = await getDataRegistration(transport, grantRegistration(grant))
      for (const id of registration.contains) {
        yield id
      }
      break
    }
    case CONTEXT.SelectedFromRegistry: {
      for (const id of grantDataInstances(grant)) {
        yield id
      }
      break
    }
    case CONTEXT.Inherited: {
      const parentGrant = await getAccessGrant(transport, grant.inheritsFromGrant!)
      for await (const parentId of dataInstanceIrisForGrant(parentGrant, transport, fetch)) {
        yield* await getChildInstanceIris(parentGrant, parentId, grantShapeTree(grant), fetch)
      }
      break
    }
    default:
      throw new Error(`Unknown scope: ${grant.scopeOfGrant}`)
  }
}

async function getChildInstanceIris(
  parentGrant: GrantData,
  parentId: string,
  childShapeTree: string,
  fetch: WhatwgFetch
): Promise<Array<string>> {
  const parentShapeTree = await loadShapeTree(grantShapeTree(parentGrant), fetch)
  const node = await frameDataInstance(parentId, fetch, parentShapeTree)
  return childIris(node, parentShapeTree, childShapeTree)
}

export interface SourceAndDelegatedGrants {
  source: Array<FinalGrantData>
  delegated: Array<GrantData>
}

async function inheritingAuthorizations(
  data: DataAuthorizationData,
  transport: SparqlTransport
): Promise<Array<DataAuthorizationData>> {
  const storedChildIris = data.hasInheritingAuthorization ?? []
  const forwardIris = await findInheritingAuthorizations(transport, data.id!)
  const iris = [...new Set([...storedChildIris, ...forwardIris])]
  return Promise.all(iris.map((iri) => getDataAuthorization(transport, iri)))
}

async function generateChildDelegatedGrantData(
  data: DataAuthorizationData,
  parentGrantIri: string,
  sourceGrant: GrantData,
  registrySet: RegistrySetData,
  grantee: string,
  deps: DataModelDependencies,
  transport: SparqlTransport
): Promise<Array<GrantData>> {
  const result: Array<GrantData> = []
  const childAuthorizations = await inheritingAuthorizations(data, transport)
  for (const childAuthorization of childAuthorizations) {
    let childSourceGrant: GrantData | undefined
    for (const childIri of sourceGrant.hasInheritingGrant ?? []) {
      const childGrant = await getAccessGrant(transport, childIri)
      if (grantShapeTree(childGrant) === childAuthorization.registeredShapeTree) {
        childSourceGrant = childGrant
        break
      }
    }
    if (!childSourceGrant) {
      continue
    }

    const storage = grantStorage(childSourceGrant)
    const hasDataRegistration = grantRegistration(childSourceGrant)
    const scopeOfGrant = CONTEXT.Inherited
    const sourceActions = grantAccessModes(childSourceGrant)
    const childGrantIri = await mintResource(registrySet.hasGrantRegistry.id, deps)
    const childData: GrantData = {
      id: childGrantIri,
      type: [CONTEXT.AccessGrant],
      access: grantAccess({
        scopeOfGrant,
        storage,
        hasDataRegistration,
        registeredShapeTree: childAuthorization.registeredShapeTree,
        owner: grantDataOwner(childSourceGrant),
        assigner: data.grantedBy,
        assignee: grantee,
        actions: childAuthorization.accessMode
          .map((mode) => asAccessModeTerm(mode) ?? mode)
          .filter((mode) => sourceActions.includes(mode)),
      }),
      scopeOfGrant,
      inheritsFromGrant: parentGrantIri,
    }
    result.push(childData)
  }
  return result
}

export class MirrorIncompleteError extends Error {
  public readonly iri: string
  public readonly kind: 'registration' | 'grant'

  public constructor(iri: string, kind: 'registration' | 'grant') {
    super(
      `reciprocal mirror is missing the ${kind} graph <${iri}> — replicate the peer side before generating delegated grants`
    )
    this.name = 'MirrorIncompleteError'
    this.iri = iri
    this.kind = kind
  }
}

interface MirroredPeer {
  reciprocal: SocialAgentRegistrationData
  grants: Array<GrantData>
}

class MirroredPeerIndex {
  private readonly transport: SparqlTransport
  private readonly registrySet: RegistrySetData
  private registrations?: Promise<Array<SocialAgentRegistrationData>>
  private readonly peers = new Map<string, Promise<MirroredPeer>>()

  public constructor(transport: SparqlTransport, registrySet: RegistrySetData) {
    this.transport = transport
    this.registrySet = registrySet
  }

  public async socialAgents(): Promise<Array<SocialAgentRegistrationData>> {
    this.registrations ??= listContained(
      this.transport,
      this.registrySet.hasSocialAgentRegistry.id
    ).then((iris) =>
      Promise.all(iris.map((iri) => getSocialAgentRegistration(this.transport, iri)))
    )
    return (await this.registrations).filter((registration) => registration.reciprocalRegistration)
  }

  public async for(registration: SocialAgentRegistrationData): Promise<MirroredPeer | undefined> {
    const reciprocalIri = registration.reciprocalRegistration
    if (!reciprocalIri) {
      return undefined
    }
    let peer = this.peers.get(reciprocalIri)
    if (!peer) {
      peer = this.load(reciprocalIri)
      this.peers.set(reciprocalIri, peer)
    }
    return peer
  }

  private async load(reciprocalIri: string): Promise<MirroredPeer> {
    const presentReciprocals = await presentGraphs(this.transport, [reciprocalIri])
    if (!presentReciprocals.has(reciprocalIri)) {
      throw new MirrorIncompleteError(reciprocalIri, 'registration')
    }
    const reciprocal = await getSocialAgentRegistration(this.transport, reciprocalIri)
    const grantIris = reciprocal.hasDataGrant ?? []
    if (grantIris.length === 0) {
      return { reciprocal, grants: [] }
    }
    const presentGrants = await presentGraphs(this.transport, grantIris)
    const missing = grantIris.find((iri) => !presentGrants.has(iri))
    if (missing) {
      throw new MirrorIncompleteError(missing, 'grant')
    }
    const grants = await Promise.all(grantIris.map((iri) => getAccessGrant(this.transport, iri)))
    return { reciprocal, grants }
  }
}

async function generateDelegatedAccessGrants(
  data: DataAuthorizationData,
  registrySet: RegistrySetData,
  peers: MirroredPeerIndex,
  grantee: string,
  deps: DataModelDependencies,
  transport: SparqlTransport,
  dataOwner?: string
): Promise<Array<GrantData>> {
  if (data.scopeOfAuthorization === INTEROP.Inherited) {
    throw new Error('this method should not be callend on data authorizations with Inherited scope')
  }
  const result: Array<GrantData> = []

  for (const agentRegistration of await peers.socialAgents()) {
    if (dataOwner && dataOwner !== agentRegistration.registeredAgent) {
      continue
    }
    if (grantee === agentRegistration.registeredAgent) {
      continue
    }
    const peer = await peers.for(agentRegistration)
    if (!peer || peer.grants.length === 0) {
      continue
    }

    let matchingGrants = peer.grants.filter(
      (grant) => grantShapeTree(grant) === data.registeredShapeTree
    )
    if (data.hasDataRegistration) {
      matchingGrants = matchingGrants.filter(
        (grant) => grantRegistration(grant) === data.hasDataRegistration
      )
    }

    for (const sourceGrant of matchingGrants) {
      const regularGrantIri = await mintResource(registrySet.hasGrantRegistry.id, deps)

      const childGrantData: Array<GrantData> = await generateChildDelegatedGrantData(
        data,
        regularGrantIri,
        sourceGrant,
        registrySet,
        grantee,
        deps,
        transport
      )
      const scope: ScopeOfGrantTerm =
        asScopeTerm(data.scopeOfAuthorization) === CONTEXT.SelectedFromRegistry ||
        asScopeTerm(sourceGrant.scopeOfGrant) === CONTEXT.SelectedFromRegistry
          ? CONTEXT.SelectedFromRegistry
          : CONTEXT.AllFromRegistry
      const storage = grantStorage(sourceGrant)
      const hasDataRegistration = grantRegistration(sourceGrant)
      const hasDataInstance =
        scope === CONTEXT.SelectedFromRegistry
          ? data.hasDataInstance?.length
            ? [...data.hasDataInstance]
            : grantDataInstances(sourceGrant)
          : undefined
      const sourceActions = grantAccessModes(sourceGrant)
      const grant: GrantData = {
        id: regularGrantIri,
        type: [CONTEXT.AccessGrant],
        access: grantAccess({
          scopeOfGrant: scope,
          storage,
          hasDataRegistration,
          hasDataInstance,
          registeredShapeTree: grantShapeTree(sourceGrant),
          owner: grantDataOwner(sourceGrant),
          assigner: data.grantedBy,
          assignee: grantee,
          actions: data.accessMode
            .map((mode) => asAccessModeTerm(mode) ?? mode)
            .filter((mode) => sourceActions.includes(mode)),
        }),
        scopeOfGrant: scope,
      }
      if (childGrantData.length) {
        grant.hasInheritingGrant = childGrantData as unknown as Array<string>
      }
      result.push(grant)
    }
  }
  return result
}

async function generateChildSourceGrantData(
  data: DataAuthorizationData,
  parentGrantIri: string,
  dataRegistrations: Array<DataRegistrationData>,
  registrySet: RegistrySetData,
  grantee: string,
  dataStorageIri: string,
  deps: DataModelDependencies,
  transport: SparqlTransport
): Promise<Array<FinalGrantData>> {
  const result: Array<FinalGrantData> = []
  const childAuthorizations = await inheritingAuthorizations(data, transport)
  for (const childAuthorization of childAuthorizations) {
    const childGrantIri = await mintResource(registrySet.hasGrantRegistry.id, deps)
    const dataRegistration = dataRegistrations.find(
      (registration) => registration.registeredShapeTree === childAuthorization.registeredShapeTree
    )
    if (!dataRegistration) {
      continue
    }

    const scopeOfGrant = CONTEXT.Inherited
    const hasDataRegistration = dataRegistration.id
    const childData: FinalGrantData = {
      id: childGrantIri,
      type: [CONTEXT.AccessGrant],
      access: grantAccess({
        scopeOfGrant,
        storage: dataStorageIri,
        hasDataRegistration,
        registeredShapeTree: childAuthorization.registeredShapeTree,
        owner: childAuthorization.grantedBy,
        assigner: childAuthorization.grantedBy,
        assignee: grantee,
        actions: childAuthorization.accessMode,
      }),
      scopeOfGrant,
      inheritsFromGrant: parentGrantIri,
    }
    result.push(childData)
  }
  return result
}

async function generateSourceAccessGrants(
  data: DataAuthorizationData,
  registrySet: RegistrySetData,
  grantee: string,
  deps: DataModelDependencies,
  transport: SparqlTransport,
  endpoints?: Map<string, string>
): Promise<Array<FinalGrantData>> {
  if (data.scopeOfAuthorization === INTEROP.Inherited) {
    throw new Error('this method should not be callend on data authorizations with Inherited scope')
  }

  const result: Array<FinalGrantData> = []

  const pods: Array<[string, string | undefined]> = endpoints
    ? [...endpoints.entries()]
    : registrySet.hasDataRegistry.map((registry) => [registry.id, undefined])
  for (const [podUrl, endpoint] of pods) {
    const podTransport = endpoint ? localSparqlTransport(endpoint) : transport

    const registrationIris = await listContained(podTransport, podUrl)
    const dataRegistrations = await Promise.all(
      registrationIris.map((iri) => getDataRegistration(podTransport, iri))
    )

    let matchingRegistration: DataRegistrationData | undefined

    if (data.hasDataRegistration) {
      matchingRegistration = dataRegistrations.find(
        (registration) => registration.id === data.hasDataRegistration
      )
    } else {
      matchingRegistration = dataRegistrations.find(
        (registration) => registration.registeredShapeTree === data.registeredShapeTree
      )
    }

    if (!matchingRegistration) {
      continue
    }

    const regularGrantIri = await mintResource(registrySet.hasGrantRegistry.id, deps)

    const childGrantData: Array<FinalGrantData> = await generateChildSourceGrantData(
      data,
      regularGrantIri,
      dataRegistrations,
      registrySet,
      grantee,
      await requireLwsStorageRoot(podUrl, deps.fetch),
      deps,
      transport
    )

    let scopeOfGrant: ScopeOfGrantTerm = CONTEXT.AllFromRegistry
    if (asScopeTerm(data.scopeOfAuthorization) === CONTEXT.SelectedFromRegistry) {
      scopeOfGrant = CONTEXT.SelectedFromRegistry
    }
    const storage = await requireLwsStorageRoot(podUrl, deps.fetch)
    const hasDataRegistration = matchingRegistration.id
    const grant: FinalGrantData = {
      id: regularGrantIri,
      type: [CONTEXT.AccessGrant],
      access: grantAccess({
        scopeOfGrant,
        storage,
        hasDataRegistration,
        hasDataInstance: data.hasDataInstance,
        registeredShapeTree: data.registeredShapeTree,
        owner: data.grantedBy,
        assigner: data.grantedBy,
        assignee: grantee,
        actions: data.accessMode,
      }),
      scopeOfGrant,
    }
    if (childGrantData.length) {
      grant.hasInheritingGrant = childGrantData.flatMap((g) => (g.id ? [g.id] : []))
    }
    result.push(grant, ...childGrantData)
  }

  if (!result.length) {
    throw new Error('no access grants were generated!')
  }
  return result
}

export async function generateAccessGrants(
  data: DataAuthorizationData,
  registrySet: RegistrySetData,
  grantee: string,
  deps: DataModelDependencies,
  transport: SparqlTransport,
  endpoints?: Map<string, string>
): Promise<SourceAndDelegatedGrants> {
  return generateAccessGrantsWithPeers(
    data,
    new MirroredPeerIndex(transport, registrySet),
    registrySet,
    grantee,
    deps,
    transport,
    endpoints
  )
}

async function generateAccessGrantsWithPeers(
  data: DataAuthorizationData,
  peers: MirroredPeerIndex,
  registrySet: RegistrySetData,
  grantee: string,
  deps: DataModelDependencies,
  transport: SparqlTransport,
  endpoints?: Map<string, string>
): Promise<SourceAndDelegatedGrants> {
  const generatedGrants: SourceAndDelegatedGrants = {
    source: [],
    delegated: [],
  }

  if (data.dataOwner && data.scopeOfAuthorization === INTEROP.AllFromRole) {
    const role = await getRole(transport, data.dataOwner)
    if (!role) {
      throw new Error(`role not found: ${data.dataOwner}`)
    }
    for (const member of role.members) {
      if (member === data.grantedBy) {
        const sourceGrants = await generateSourceAccessGrants(
          data,
          registrySet,
          grantee,
          deps,
          transport,
          endpoints
        )
        generatedGrants.source.push(...sourceGrants)
      } else {
        const delegatedGrants = await generateDelegatedAccessGrants(
          data,
          registrySet,
          peers,
          grantee,
          deps,
          transport,
          member
        )
        generatedGrants.delegated.push(...delegatedGrants)
      }
    }
    return generatedGrants
  }

  if (!data.dataOwner || data.dataOwner === data.grantedBy) {
    generatedGrants.source = await generateSourceAccessGrants(
      data,
      registrySet,
      grantee,
      deps,
      transport,
      endpoints
    )
  }

  if (!data.dataOwner || data.dataOwner !== data.grantedBy) {
    generatedGrants.delegated = await generateDelegatedAccessGrants(
      data,
      registrySet,
      peers,
      grantee,
      deps,
      transport,
      data.dataOwner
    )
  }

  return generatedGrants
}

export async function generateGrantsForAuthorization(
  dataAuthorizations: Array<DataAuthorizationData>,
  registrySet: RegistrySetData,
  grantee: string,
  deps: DataModelDependencies,
  transport: SparqlTransport,
  endpoints?: Map<string, string>
): Promise<GeneratedGrants> {
  const sourceGrants: Array<FinalGrantData> = []
  const delegatedGrants: Array<GrantData> = []
  const peers = new MirroredPeerIndex(transport, registrySet)

  for (const dataAuthorization of dataAuthorizations) {
    if (dataAuthorization.scopeOfAuthorization === INTEROP.Inherited) {
      continue
    }
    const grants = await generateAccessGrantsWithPeers(
      dataAuthorization,
      peers,
      registrySet,
      grantee,
      deps,
      transport,
      endpoints
    )
    sourceGrants.push(...grants.source)
    delegatedGrants.push(...grants.delegated)
  }

  return {
    sourceGrants,
    delegatedGrants,
  }
}
