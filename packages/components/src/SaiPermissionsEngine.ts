import { QueryEngine } from '@comunica/query-sparql-rdfjs'
import { ShapeTree } from '@janeirodigital/interop-data-model'
const loadShapeTree = loader(ShapeTree.fromJsonLd)

import {
  ACCESS_ACTIONS,
  CONTEXT,
  INTEROP,
  asAccessModeTerm,
  asScopeTerm,
  scopeIri,
  LWS,
  ODRL,
  ODRL_ID_JAG_CONTEXT,
  loader,
  toStore,
} from '@janeirodigital/interop-utils'
import type { Quad } from '@rdfjs/types'
import { arrayifyStream } from '@solid/community-server'
import type { StorageLocationStrategy } from '@solid/community-server'
import type {
  Credentials,
  PermissionMap,
  PermissionReport,
  PolicyEngine,
} from '@solidlab/policy-engine'
import { ACP, PERMISSIONS } from '@solidlab/policy-engine'
import { SparqlEndpointFetcher } from 'fetch-sparql-endpoint'
import type { IBindings } from 'fetch-sparql-endpoint'
import { getLoggerFor } from 'global-logger-factory'
import { DataFactory, Store } from 'n3'

import type { PodEndpointStore } from './PodEndpointStore.js'
import type { SaiAuthorizationManager } from './SaiAuthorizationManager.js'

enum TargetType {
  Registry = 'Registry',
  Registration = 'Registration',
  Resource = 'Resource',
}

type AccessClaimCredentials = Credentials & {
  access?: unknown
  accessContext?: string
  storage?: string
  scope?: Array<string>
}

interface GrantIdentity {
  agent: string
  client: string
}

const PUBLIC_IDENTITY: GrantIdentity = {
  agent: ACP.PublicAgent,
  client: ACP.PublicClient,
}

// oxlint-disable-next-line typescript/unbound-method -- n3's DataFactory methods never read `this`
const { namedNode } = DataFactory

export class SaiPermissionsEngine implements PolicyEngine {
  private readonly logger = getLoggerFor(this)
  private readonly queryEngine = new QueryEngine()

  constructor(
    protected readonly manager: SaiAuthorizationManager,
    private readonly storageStrategy: StorageLocationStrategy,
    private readonly endpointStore: PodEndpointStore
  ) {}

  private async resolvePodEndpoint(resourceId: string): Promise<string | undefined> {
    let podUrl: string
    try {
      podUrl = (await this.storageStrategy.getStorageIdentifier({ path: resourceId })).path
    } catch {
      return undefined
    }
    const record = await this.endpointStore.findSparqlByPodUrl(podUrl)
    return record?.endpoint
  }
  async getPermissions(target: string, credentials: Credentials): Promise<PermissionMap> {
    const claimData = await this.findAccessClaimData(target, credentials)
    if (claimData !== undefined) {
      return this.getClaimPermissions(target, credentials, claimData)
    }

    const { scope: rawScope } = credentials as AccessClaimCredentials
    const scope = new Set(
      Array.isArray(rawScope)
        ? rawScope.filter((value): value is string => typeof value === 'string')
        : []
    )
    if (scope.has('owner')) {
      return this.permissionMap(Object.values(ACCESS_ACTIONS))
    }
    if (scope.has('admin')) {
      return this.permissionMap([ACCESS_ACTIONS.read])
    }
    return this.permissionMap([])
  }

  async getPublicPermissions(target: string): Promise<PermissionMap> {
    let data: Awaited<ReturnType<SaiAuthorizationManager['getAuthorizationData']>>
    try {
      data = await this.manager.getAuthorizationData(target)
    } catch (error: unknown) {
      this.logger.warn(`could not read public grants for ${target}: ${(error as Error).message}`)
      return this.permissionMap([])
    }
    if (!data) {
      return this.permissionMap([])
    }
    const quads: Array<Quad> = Array.isArray(data) ? data : [...data]
    return this.evaluateTarget(target, quads, PUBLIC_IDENTITY, (parent) =>
      this.getPublicPermissions(parent)
    )
  }

  private permissionMap(rawModes: Array<string>): PermissionMap {
    const modes = new Set(rawModes.map((mode) => asAccessModeTerm(mode) ?? mode))
    const permissions: PermissionMap = {}
    if (modes.has(CONTEXT.create)) {
      permissions[PERMISSIONS.Create] = true
      permissions[PERMISSIONS.Append] = true
    }
    if (modes.has(CONTEXT.read)) {
      permissions[PERMISSIONS.Read] = true
    }
    if (modes.has(CONTEXT.modify)) {
      permissions[PERMISSIONS.Modify] = true
    }
    if (modes.has(CONTEXT.delete)) {
      permissions[PERMISSIONS.Delete] = true
    }
    return permissions
  }

  private async findAccessClaimData(
    target: string,
    credentials: Credentials
  ): Promise<Array<Quad> | undefined> {
    const { access, accessContext } = credentials as AccessClaimCredentials
    if (access === undefined) {
      return undefined
    }
    if (accessContext !== ODRL_ID_JAG_CONTEXT) {
      return []
    }

    try {
      const policies = Array.isArray(access) ? access : [access]
      const store = await toStore({ '@context': accessContext, '@graph': policies })
      const storages = new Set(
        store.getObjects(null, namedNode(LWS.storage), null).map((term) => term.value)
      )
      const storage = await this.manager.getStorage(target)
      if (storages.size !== 1 || !storage || [...storages][0] !== storage) {
        return []
      }

      const claimPolicies = [...store.getSubjects(namedNode(ODRL.permission), null, null)]
      const rootByPolicy = new Map<string, string>()
      claimPolicies.forEach((policy, index) => {
        const root = `urn:sai:ld:access-claim:${index}`
        for (const ref of [policy, ...store.getObjects(policy, namedNode(ODRL.uid), null)]) {
          if (ref.termType === 'NamedNode') {
            rootByPolicy.set(ref.value, root)
          }
        }
      })
      claimPolicies.forEach((policy, index) => {
        const grant = namedNode(`urn:sai:ld:access-claim:${index}`)
        store.addQuad(grant, namedNode(LWS.access), policy)
        for (const inherited of store.getObjects(
          policy,
          namedNode(INTEROP.inheritsFromGrant),
          null
        )) {
          const mapped = rootByPolicy.get(inherited.value) ?? inherited.value
          store.addQuad(grant, namedNode(INTEROP.inheritsFromGrant), namedNode(mapped))
        }
      })
      return [...store]
    } catch (error: unknown) {
      this.logger.warn(`Ignoring an unparseable ODRL access claim: ${error}`)
      return []
    }
  }

  private async getClaimPermissions(
    target: string,
    credentials: Credentials,
    data: Array<Quad>
  ): Promise<PermissionMap> {
    return this.evaluateTarget(target, data, undefined, (parent) =>
      this.getPermissions(parent, credentials)
    )
  }

  private async evaluateTarget(
    target: string,
    data: Array<Quad>,
    identity: GrantIdentity | undefined,
    parentPermissions: (id: string) => Promise<PermissionMap>
  ): Promise<PermissionMap> {
    const targetType = await this.determineTargetType(target)
    let modes: Array<string>
    switch (targetType) {
      case TargetType.Registry:
        modes = await this.findRegistrationModes(data, target, identity)
        break
      case TargetType.Registration: {
        const inheritedGrant = await this.findGrant(data, target, INTEROP.Inherited, identity)
        modes = [
          ...new Set([
            ...(await this.findRegistrationModes(data, target, identity)),
            ...(inheritedGrant ? await this.getAccessModes(data, inheritedGrant) : []),
          ]),
        ]
        break
      }
      case TargetType.Resource: {
        const resourceModes = await this.findResourceModes(data, target, identity)
        const registrationId = await this.getRegistrationId(target)
        const registryModes = registrationId
          ? await this.findRegistrationModes(data, registrationId, identity)
          : []
        const inheritedModes = await this.findInheritedModes(
          data,
          target,
          identity,
          parentPermissions
        )
        modes = [...new Set([...resourceModes, ...registryModes, ...inheritedModes])]
        break
      }
      default:
        throw new Error(`unexpected IRI: ${target}`)
    }
    return this.permissionMap(modes)
  }

  getPermissionsWithReport(): Promise<PermissionReport> {
    throw new Error('do not use')
  }

  async getAccessModes(data: Array<Quad>, grantId: string): Promise<Array<string>> {
    const store = new Store([...data])
    const modesQuery = `
    SELECT ?action WHERE {
      <${grantId}> <${LWS.access}> ?policy .
      ?policy <${ODRL.permission}> ?permission .
      ?permission <${ODRL.action}> ?action .
    }
  `
    const modesBindingsStream = await this.queryEngine.queryBindings(modesQuery, {
      sources: [store],
    })
    const modesBindings = await modesBindingsStream.toArray()
    return modesBindings
      .map((b) => b.get('action')?.value)
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
  }

  async findGrant(
    data: Array<Quad>,
    id: string,
    scope: string,
    identity?: GrantIdentity
  ): Promise<string | undefined> {
    let registrationId = id
    const selected = asScopeTerm(scope) === CONTEXT.SelectedFromRegistry
    if (selected) {
      const resolved = await this.getRegistrationId(id)
      if (!resolved) {
        return undefined
      }
      registrationId = resolved
    }
    const store = new Store([...data])
    const grantQuery = `
      SELECT * WHERE {
        ?s
          <${LWS.access}> ?policy .
        ?policy
          <${INTEROP.scopeOfGrant}> <${scopeIri(scope)}> ;
          <${ODRL.permission}> ?permission .
        ?permission <${ODRL.target}> ?target .
        ${
          selected
            ? `?target <${ODRL.source}> <${id}> .
               ?target <${INTEROP.hasDataRegistration}> <${registrationId}> .`
            : `?target <${ODRL.source}> <${registrationId}> .`
        }
        ${
          identity
            ? `?permission <${ODRL.assigner}> <${identity.agent}> .
               ?permission <${ODRL.assignee}> <${identity.client}> .`
            : ''
        }
      }
    `
    const grantBindingsStream = await this.queryEngine.queryBindings(grantQuery, {
      sources: [store],
    })
    const grantBindings = await grantBindingsStream.toArray()
    return grantBindings[0]?.get('s')?.value
  }

  async findRegistrationModes(
    data: Array<Quad>,
    registrationId: string,
    identity?: GrantIdentity
  ): Promise<Array<string>> {
    const grantId = await this.findGrant(data, registrationId, INTEROP.AllFromRegistry, identity)
    if (!grantId) {
      return []
    }
    return this.getAccessModes(data, grantId)
  }

  async findResourceModes(
    data: Array<Quad>,
    resourceId: string,
    identity?: GrantIdentity
  ): Promise<Array<string>> {
    const grantId = await this.findGrant(data, resourceId, INTEROP.SelectedFromRegistry, identity)
    if (!grantId) {
      return []
    }
    return this.getAccessModes(data, grantId)
  }

  async findInheritedModes(
    data: Array<Quad>,
    resourceId: string,
    identity: GrantIdentity | undefined,
    parentPermissions: (id: string) => Promise<PermissionMap>
  ): Promise<Array<string>> {
    const registrationId = await this.getRegistrationId(resourceId)
    if (!registrationId) {
      return []
    }
    const grantId = await this.findGrant(data, registrationId, INTEROP.Inherited, identity)
    if (!grantId) {
      return []
    }
    const parentGrantId = await this.findObject(data, grantId, INTEROP.inheritsFromGrant)
    if (!parentGrantId) {
      throw new Error(`parent not found for Inherited grant: ${grantId}`)
    }
    const parentResourceId = await this.findParentResource(data, grantId, parentGrantId, resourceId)
    if (!parentResourceId) {
      return []
    }
    const parentResourcePermissions = await parentPermissions(parentResourceId)
    if (parentResourcePermissions[PERMISSIONS.Read]) {
      return this.getAccessModes(data, grantId)
    }
    return []
  }

  async findObject(
    data: Array<Quad>,
    subject: string,
    predicate: string
  ): Promise<string | undefined> {
    const query = `
      SELECT * WHERE {
        <${subject}>
          <${predicate}> ?o .
      }
    `
    const store = new Store([...data])
    const bindingsStream = await this.queryEngine.queryBindings(query, {
      sources: [store],
    })
    const bindings = await bindingsStream.toArray()
    return bindings[0].get('o')?.value
  }

  async findGrantTarget(
    data: Array<Quad>,
    grantId: string
  ): Promise<{ source?: string; registration?: string; shapeTree?: string }> {
    const query = `
      SELECT ?source ?registration ?shapeTree WHERE {
        <${grantId}> <${LWS.access}> ?policy .
        ?policy <${ODRL.permission}> ?permission .
        ?permission <${ODRL.target}> ?target .
        OPTIONAL { ?target <${ODRL.source}> ?source }
        OPTIONAL { ?target <${INTEROP.hasDataRegistration}> ?registration }
        OPTIONAL { ?target <${INTEROP.registeredShapeTree}> ?shapeTree }
      }
    `
    const store = new Store([...data])
    const bindingsStream = await this.queryEngine.queryBindings(query, {
      sources: [store],
    })
    const bindings = await bindingsStream.toArray()
    return {
      source: bindings[0]?.get('source')?.value,
      registration: bindings[0]?.get('registration')?.value,
      shapeTree: bindings[0]?.get('shapeTree')?.value,
    }
  }

  async findParentResource(
    data: Array<Quad>,
    childGrantId: string,
    parentGrantId: string,
    resourceId: string
  ): Promise<string | undefined> {
    const parentTarget = await this.findGrantTarget(data, parentGrantId)
    const childTarget = await this.findGrantTarget(data, childGrantId)
    const parentShapeTreeId = parentTarget.shapeTree
    const childShapeTreeId = childTarget.shapeTree
    if (!parentShapeTreeId || !childShapeTreeId) {
      return undefined
    }
    const shapeTree = await loadShapeTree(parentShapeTreeId, fetch)
    const shapeTreeReference = shapeTree.references.find(
      (stRef) => stRef.shapeTree === childShapeTreeId
    )
    if (!shapeTreeReference) {
      return undefined
    }
    const predicate = shapeTreeReference.viaPredicate.value
    const endpoint = await this.resolvePodEndpoint(resourceId)
    if (!endpoint) {
      return undefined
    }
    const fetcher = new SparqlEndpointFetcher()
    const bindingsStream = await fetcher.fetchBindings(
      endpoint,
      `
          SELECT * WHERE {
            GRAPH ?g {?s <${predicate}> <${resourceId}> }
          }
        `
    )
    const results = await arrayifyStream<IBindings>(bindingsStream)
    const parentId = results[0]?.['s'].value
    if (!parentId) {
      return undefined
    }
    const parentRegistrationId = parentTarget.registration ?? parentTarget.source
    if (!parentRegistrationId) {
      return undefined
    }
    const actualParent = await this.getRegistrationId(parentId)
    if (!actualParent || actualParent !== parentRegistrationId) {
      return undefined
    }
    return parentId
  }

  private async getRegistrationId(id: string): Promise<string | undefined> {
    return this.getParentFromStore(id)
  }

  private async getParentFromStore(id: string): Promise<string | undefined> {
    const endpoint = await this.resolvePodEndpoint(id)
    if (!endpoint) {
      return undefined
    }
    const fetcher = new SparqlEndpointFetcher()
    const bindingsStream = await fetcher.fetchBindings(
      endpoint,
      `SELECT ?parent WHERE { GRAPH ?g { <${id}> <${LWS.partOf}> ?parent } }`
    )
    const bindings = await arrayifyStream<IBindings>(bindingsStream)
    return bindings[0]?.parent.value
  }

  private async getResourceTypes(id: string): Promise<Array<string>> {
    const endpoint = await this.resolvePodEndpoint(id)
    if (!endpoint) {
      return []
    }
    const fetcher = new SparqlEndpointFetcher()
    const bindingsStream = await fetcher.fetchBindings(
      endpoint,
      `SELECT DISTINCT ?type WHERE { GRAPH ?g { <${id}> a ?type } }`
    )
    const bindings = await arrayifyStream<IBindings>(bindingsStream)
    return bindings.map((binding) => binding.type.value)
  }

  async determineTargetType(id: string): Promise<TargetType | undefined> {
    const storage = await this.manager.getStorage(id)
    if (id === storage) {
      return TargetType.Registry
    }
    const types = await this.getResourceTypes(id)
    if (types.includes(INTEROP.DataRegistration)) {
      return TargetType.Registration
    }
    const parent = await this.getParentFromStore(id)
    if (parent === storage) {
      return TargetType.Registration
    }
    if (parent) {
      const grandParent = await this.getParentFromStore(parent)
      if (grandParent === storage) {
        return TargetType.Resource
      }
    }
    return TargetType.Resource
  }
}
