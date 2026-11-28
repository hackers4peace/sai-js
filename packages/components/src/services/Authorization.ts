import type {
  AuthorizationStructure,
  DataAuthorizationStructure,
} from '@janeirodigital/interop-authorization-agent'
import {
  AccessNeedGroup as AccessNeedGroupModule,
  AccessNeed as AccessNeedModule,
  ActivityRegistry,
  buildNestedDataAuthorizations,
  findAuthorizationsForGrantee,
  findInheritingAuthorizations,
  generateDataAuthorizations,
  getDataAuthorization as getDataAuthorizationFromSparql,
  getOpenSentAccessRequests,
  listContained,
  accessNeedGroup as resolveAccessNeedGroup,
} from '@janeirodigital/interop-authorization-agent'
import {
  AccessRequest,
  ClientIdDocument,
  ShapeTree,
  grantDataInstances,
  grantRegistration,
  grantShapeTree,
  grantStorage,
} from '@janeirodigital/interop-data-model'
import type {
  AccessNeedData,
  AccessNeedGroupData,
  AccessRequestArchived,
  AuthorizationDenied,
  AuthorizationGranted,
  AuthorizationRevoked,
  DataAuthorizationRef,
  EmbeddedAuthorization,
  GrantData,
  NeedBasedAccessRequestGroup,
} from '@janeirodigital/interop-data-model'
const loadShapeTree = loader(ShapeTree.fromJsonLd)
const loadClientIdDocument = loader(ClientIdDocument.fromJsonLd)
const loadNeedBasedAccessRequest = loader(AccessRequest.fromJsonLd)

import { CONTEXT, INTEROP, asScopeTerm, loader, pickLanguage } from '@janeirodigital/interop-utils'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import type { AuthorizationList } from '@janeirodigital/sai-api-messages'
import {
  AccessNeed,
  AccessRequestArchivedMessage,
  AuthorizationGrantedMessage,
  IRI,
} from '@janeirodigital/sai-api-messages'
import type {
  Authorization,
  AuthorizationData,
  AuthorizationRevocationFailure,
} from '@janeirodigital/sai-api-messages'
import type { Brand } from 'effect/Brand'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import { ContextError } from './Context.js'
import { dataRegistrationContains } from './peerData.js'
import {
  getDataRegistration as getDataRegistrationFromSparql,
  getReciprocalGrants,
  listRegistrationsByShapeTrees,
  sparqlTransportFor,
  sparqlTransportForPod,
} from './queries/org.js'
import { listSocialAgentRegistrations } from './SocialAgentRegistry.js'

function shapeTreeLabel(fetch: WhatwgFetch, lang: string) {
  const labels = new Map<string, Promise<string>>()
  return (shapeTreeIri: string): Promise<string> => {
    let label = labels.get(shapeTreeIri)
    if (label === undefined) {
      label = (async (): Promise<string> => {
        try {
          const shapeTree = await loadShapeTree(shapeTreeIri, fetch)
          const description = await ShapeTree.getDescription(shapeTree, lang, fetch)
          return pickLanguage(description?.label, lang) ?? shapeTreeIri
        } catch {
          return shapeTreeIri
        }
      })()
      labels.set(shapeTreeIri, label)
    }
    return label
  }
}

const formatAccessNeed = async (
  accessNeed: AccessNeedData,
  descriptionsLang: string,
  fetch: WhatwgFetch,
  shapeTreeLabelFor: (shapeTreeIri: string) => Promise<string>
): Promise<Schema.Type<typeof AccessNeed>> => {
  const description = await AccessNeedModule.getDescription(
    accessNeed,
    descriptionsLang,
    fetch
  ).catch((): undefined => undefined)

  return AccessNeed.make({
    id: IRI.make(accessNeed.id),
    label: pickLanguage(description?.label, descriptionsLang) ?? '',
    description: pickLanguage(description?.definition, descriptionsLang),
    required: accessNeed.required,
    access: accessNeed.accessMode.map((mode) => IRI.make(mode)),
    shapeTree: {
      id: IRI.make(accessNeed.registeredShapeTree),
      label: await shapeTreeLabelFor(accessNeed.registeredShapeTree),
    },
    parent: accessNeed.inheritsFromNeed ? IRI.make(accessNeed.inheritsFromNeed) : undefined,
    ...(accessNeed.hasDataInstance?.length
      ? { dataInstances: accessNeed.hasDataInstance.map((instance) => IRI.make(instance)) }
      : {}),
    ...(accessNeed.hasDataRegistration
      ? { dataRegistration: IRI.make(accessNeed.hasDataRegistration) }
      : {}),
    children: accessNeed.children
      ? await Promise.all(
          accessNeed.children.map((child) =>
            formatAccessNeed(child, descriptionsLang, fetch, shapeTreeLabelFor)
          )
        )
      : undefined,
  })
}

interface DataRegistrationSummary {
  id: IRI
  label: string
  shapeTree: string
  count: number
  dataRegistry?: IRI
}

async function findUserDataRegistrations(
  ctx: ResolvedContext,
  accessNeedGroup: AccessNeedGroupData,
  shapeTreeLabelFor: (shapeTreeIri: string) => Promise<string>
) {
  const dataRegistrations: Array<DataRegistrationSummary> = []
  const shapeTrees = [
    ...new Set(accessNeedGroup.accessNeeds.map((accessNeed) => accessNeed.registeredShapeTree)),
  ]
  for (const podUrl of ctx.endpoints.keys()) {
    const transport = sparqlTransportForPod(ctx, podUrl)
    const iris = await listRegistrationsByShapeTrees(transport, podUrl, shapeTrees)
    const registrations = await Promise.all(
      iris.map((iri) => getDataRegistrationFromSparql(transport, iri))
    )
    for (const accessNeed of accessNeedGroup.accessNeeds) {
      for (const dataRegistration of registrations) {
        if (dataRegistration.registeredShapeTree !== accessNeed.registeredShapeTree) {
          continue
        }
        dataRegistrations.push({
          id: IRI.make(dataRegistration.id),
          dataRegistry: IRI.make(podUrl),
          label: await shapeTreeLabelFor(dataRegistration.registeredShapeTree),
          shapeTree: accessNeed.registeredShapeTree,
          count: dataRegistration.contains.length,
        })
        break
      }
    }
  }
  return dataRegistrations
}

async function findSocialAgentDataRegistrations(
  accessGrants: Array<GrantData>,
  accessNeedGroup: AccessNeedGroupData,
  ctx: ResolvedContext,
  shapeTreeLabelFor: (shapeTreeIri: string) => Promise<string>
) {
  const dataRegistrations: Array<DataRegistrationSummary> = []
  for (const accessGrant of accessGrants) {
    for (const accessNeed of accessNeedGroup.accessNeeds) {
      if (
        grantShapeTree(accessGrant) === accessNeed.registeredShapeTree &&
        asScopeTerm(accessGrant.scopeOfGrant) !== CONTEXT.Inherited
      ) {
        dataRegistrations.push({
          id: IRI.make(grantRegistration(accessGrant)),
          label: await shapeTreeLabelFor(accessNeed.registeredShapeTree),
          shapeTree: accessNeed.registeredShapeTree,
          count:
            asScopeTerm(accessGrant.scopeOfGrant) === CONTEXT.SelectedFromRegistry
              ? grantDataInstances(accessGrant).length
              : (
                  await dataRegistrationContains(
                    ctx,
                    grantStorage(accessGrant),
                    grantRegistration(accessGrant)
                  )
                ).length,
        })
      }
    }
  }
  return dataRegistrations
}

function accessNeedFromEmbedded(node: Record<string, unknown>, parentId?: string): AccessNeedData {
  const children = (
    (node.hasInheritingNeed as Array<Record<string, unknown>> | undefined) ?? []
  ).map((child) => accessNeedFromEmbedded(child, node.id as string))
  return {
    id: node.id as string,
    type: (node.type as Array<string> | undefined) ?? [],
    registeredShapeTree: node.registeredShapeTree as string,
    inheritsFromNeed: parentId,
    hasInheritingNeed: children.map((child) => child.id),
    accessMode: (node.accessMode as Array<string>) ?? [],
    required: node.required === INTEROP.AccessRequired,
    children,
    descriptionLanguages: [],
    ...(node.hasDataInstance ? { hasDataInstance: node.hasDataInstance as Array<string> } : {}),
    ...(node.hasDataRegistration
      ? { hasDataRegistration: node.hasDataRegistration as string }
      : {}),
  }
}

function accessNeedGroupFromEmbedded(group: NeedBasedAccessRequestGroup): AccessNeedGroupData {
  const accessNeeds = (
    (group.hasAccessNeed as unknown as Array<Record<string, unknown>>) ?? []
  ).map((need) => accessNeedFromEmbedded(need))
  return {
    id: group.id,
    type: group.type,
    hasAccessNeed: accessNeeds.map((need) => need.id),
    accessNeeds,
  }
}

export const getDescriptions = async (
  ctx: ResolvedContext,
  agentIri: string,
  preferredLang: string,
  accessNeedGroupIri?: string & Brand<'IRI'>,
  accessRequestIri?: string
): Promise<Schema.Type<typeof AuthorizationData>> => {
  let fromRequest = false
  let accessNeedGroupIriResolved: string
  const transport = sparqlTransportFor(ctx)
  if (accessRequestIri) {
    fromRequest = true
  } else if (accessNeedGroupIri) {
    accessNeedGroupIriResolved = accessNeedGroupIri
  } else {
    const clientIdDocument = await loadClientIdDocument(agentIri, ctx.session.fetch)
    if (!clientIdDocument.hasAccessNeedGroup) {
      return null
    }
    accessNeedGroupIriResolved = clientIdDocument.hasAccessNeedGroup
  }

  const accessNeedGroup = fromRequest
    ? accessNeedGroupFromEmbedded(
        (await loadNeedBasedAccessRequest(accessRequestIri, ctx.session.fetch)).hasAccessNeedGroup
      )
    : await resolveAccessNeedGroup(accessNeedGroupIriResolved, ctx.session.fetch, preferredLang)

  const reliableDescriptionLanguages = await AccessNeedGroupModule.reliableDescriptionLanguages(
    accessNeedGroup,
    ctx.session.fetch
  )
  const descriptionLanguages = [...reliableDescriptionLanguages]
  const descriptionsLang = fromRequest
    ? preferredLang
    : reliableDescriptionLanguages.has(preferredLang)
      ? preferredLang
      : descriptionLanguages[0]
  const shapeTreeLabelFor = shapeTreeLabel(ctx.session.fetch, descriptionsLang)

  const dataOwners: Array<{
    id: string & Brand<'IRI'>
    label: string
    dataRegistrations: Array<{
      id: string & Brand<'IRI'>
      dataRegistry?: string & Brand<'IRI'>
      label: string
      shapeTree: string
      count: number
    }>
  }> = [
    {
      id: IRI.make(ctx.webId),
      label: ctx.webId,
      dataRegistrations: await findUserDataRegistrations(ctx, accessNeedGroup, shapeTreeLabelFor),
    },
  ]

  for (const socialAgentRegistration of await listSocialAgentRegistrations(ctx)) {
    if (socialAgentRegistration.reciprocalRegistration) {
      const accessGrants = await getReciprocalGrants(
        transport,
        socialAgentRegistration.reciprocalRegistration
      )
      const dataRegistrations = await findSocialAgentDataRegistrations(
        accessGrants,
        accessNeedGroup,
        ctx,
        shapeTreeLabelFor
      )
      if (dataRegistrations.length) {
        dataOwners.push({
          id: IRI.make(socialAgentRegistration.registeredAgent),
          label: pickLanguage(socialAgentRegistration.label, preferredLang) ?? '',
          dataRegistrations,
        })
      }
    }
  }
  const descriptions = fromRequest
    ? undefined
    : await AccessNeedGroupModule.getDescription(
        accessNeedGroup,
        descriptionsLang,
        ctx.session.fetch
      )

  return {
    id: IRI.make(agentIri),
    accessNeedGroup: {
      id: IRI.make(accessNeedGroup.id),
      label: pickLanguage(descriptions?.label, preferredLang) ?? '',
      description: pickLanguage(descriptions?.definition, preferredLang),
      needs: await Promise.all(
        accessNeedGroup.accessNeeds.map((need) =>
          formatAccessNeed(need, descriptionsLang, ctx.session.fetch, shapeTreeLabelFor)
        )
      ),
      descriptionLanguages,
      lang: descriptionsLang,
    },
    dataOwners,
  }
}

export const listAuthorizations = async (
  ctx: ResolvedContext,
  grantee: string,
  lang: string
): Promise<Schema.Type<typeof AuthorizationList>> => {
  const dataAuthorizations = await findAuthorizationsForGrantee(
    sparqlTransportFor(ctx),
    ctx.registrySet,
    grantee
  )

  const shapeTreeLabelFor = shapeTreeLabel(ctx.session.fetch, lang)
  const labels = new Map<string, string>()
  await Promise.all(
    [
      ...new Set(
        dataAuthorizations.map((dataAuthorization) => dataAuthorization.registeredShapeTree)
      ),
    ].map(async (shapeTreeIri) => {
      labels.set(shapeTreeIri, await shapeTreeLabelFor(shapeTreeIri))
    })
  )

  return dataAuthorizations
    .map((dataAuthorization) => ({
      id: IRI.make(dataAuthorization.id),
      grantee: IRI.make(dataAuthorization.grantee),
      grantedBy: IRI.make(dataAuthorization.grantedBy),
      registeredShapeTree: IRI.make(dataAuthorization.registeredShapeTree),
      scopeOfAuthorization: IRI.make(dataAuthorization.scopeOfAuthorization),
      ...(dataAuthorization.dataOwner ? { dataOwner: IRI.make(dataAuthorization.dataOwner) } : {}),
      ...(dataAuthorization.hasDataRegistration
        ? { hasDataRegistration: IRI.make(dataAuthorization.hasDataRegistration) }
        : {}),
      ...(dataAuthorization.satisfiesAccessNeed
        ? { satisfiesAccessNeed: IRI.make(dataAuthorization.satisfiesAccessNeed) }
        : {}),
      ...(dataAuthorization.inheritsFromAuthorization
        ? { inheritsFromAuthorization: IRI.make(dataAuthorization.inheritsFromAuthorization) }
        : {}),
      accessMode: dataAuthorization.accessMode.map((mode) => IRI.make(mode)),
      ...(dataAuthorization.hasDataInstance
        ? {
            hasDataInstance: dataAuthorization.hasDataInstance.map((instance) =>
              IRI.make(instance)
            ),
          }
        : {}),
      ...(dataAuthorization.hasInheritingAuthorization
        ? {
            hasInheritingAuthorization: dataAuthorization.hasInheritingAuthorization.map((child) =>
              IRI.make(child)
            ),
          }
        : {}),
      shapeTreeLabel:
        labels.get(dataAuthorization.registeredShapeTree) ?? dataAuthorization.registeredShapeTree,
    }))
    .toSorted(
      (a, b) =>
        (a.dataOwner ?? '\uffff').localeCompare(b.dataOwner ?? '\uffff') ||
        a.registeredShapeTree.localeCompare(b.registeredShapeTree) ||
        a.id.localeCompare(b.id)
    )
}

export class AuthorizationRevocationError extends Error {
  readonly code: 'unauthorized' | 'empty-selection' | 'not-a-data-authorization' | 'mixed-grantee'
  readonly authorizations: Array<string>

  constructor(
    code: AuthorizationRevocationError['code'],
    authorizations: ReadonlyArray<string>,
    message: string
  ) {
    super(message)
    this.name = 'AuthorizationRevocationError'
    this.code = code
    this.authorizations = [...authorizations]
  }
}

export function toAuthorizationRevocationFailure(err: unknown): AuthorizationRevocationFailure {
  if (err instanceof AuthorizationRevocationError) {
    switch (err.code) {
      case 'empty-selection':
        return { code: 'empty-selection' }
      case 'not-a-data-authorization':
        return {
          code: 'not-a-data-authorization',
          authorization: err.authorizations[0] as IRI,
        }
      case 'mixed-grantee':
      case 'unauthorized':
        return { code: err.code, authorizations: err.authorizations as Array<IRI> }
    }
  }
  if (err instanceof ContextError) {
    return { code: 'unauthorized', authorizations: [] }
  }
  throw err
}

export const revokeAuthorizations = async (
  ctx: ResolvedContext,
  authorizations: ReadonlyArray<string>
): Promise<{ activityId?: string; authorizations: Array<string> }> => {
  if (authorizations.length === 0) {
    throw new AuthorizationRevocationError(
      'empty-selection',
      [],
      'RevokeAuthorizations requires at least one authorization'
    )
  }
  const registry = ctx.registrySet.hasAuthorizationRegistry
  if (!registry) {
    throw new Error('authorization registry not found in registry set')
  }
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }

  const transport = sparqlTransportFor(ctx)
  const contained = new Set(await listContained(transport, registry.id))
  const refs = new Map<string, DataAuthorizationRef>()
  let grantee: string | undefined

  const queue = [...authorizations]
  while (queue.length > 0) {
    const iri = queue.shift()
    if (refs.has(iri) || !contained.has(iri)) {
      continue
    }
    const dataAuthorization = await getDataAuthorizationFromSparql(transport, iri)
    if (!dataAuthorization.type.includes(INTEROP.DataAuthorization)) {
      throw new AuthorizationRevocationError(
        'not-a-data-authorization',
        [iri],
        `resource ${iri} is not a DataAuthorization`
      )
    }
    if (grantee === undefined) {
      grantee = dataAuthorization.grantee
    }
    if (dataAuthorization.grantee !== grantee) {
      throw new AuthorizationRevocationError(
        'mixed-grantee',
        [...refs.keys(), iri],
        'all authorizations must have the same grantee'
      )
    }
    refs.set(iri, { id: iri, type: dataAuthorization.type })
    for (const child of await findInheritingAuthorizations(transport, iri)) {
      if (!refs.has(child)) {
        queue.push(child)
      }
    }
  }

  if (refs.size === 0) {
    return { authorizations: [] }
  }

  const activity: Omit<AuthorizationRevoked, 'id'> = {
    type: ['Activity', 'AuthorizationRevoked'],
    actor: ctx.webId,
    object: [...refs.values()],
    grantee,
    createdAt: new Date().toISOString(),
  }
  const created = await ActivityRegistry.createActivity(
    activityRegistry,
    {
      fetch: ctx.session.fetch,
      randomUUID: ctx.session.randomUUID,
      identifierStrategies: ctx.session.identifierStrategies,
    },
    activity
  )
  return { activityId: created.id, authorizations: [...refs.keys()] }
}

export const recordAuthorization = async (
  ctx: ResolvedContext,
  authorization: Schema.Type<typeof Authorization>,
  accessRequestIri?: string
): Promise<Schema.Type<typeof AuthorizationGrantedMessage>> => {
  const structure: AuthorizationStructure = {
    grantee: authorization.grantee,
    hasAccessNeedGroup: authorization.accessNeedGroup,
    granted: authorization.granted,
    dataAuthorizations: authorization.granted
      ? (authorization.dataAuthorizations.map((dataAuthorization) => ({
          accessNeed: dataAuthorization.accessNeed,
          scopeOfAuthorization: INTEROP[dataAuthorization.scope],
          dataOwner: dataAuthorization.dataOwner,
          hasDataRegistration: dataAuthorization.dataRegistration,
          hasDataInstance: dataAuthorization.dataInstances
            ? [...dataAuthorization.dataInstances]
            : undefined,
        })) satisfies Array<DataAuthorizationStructure>)
      : undefined,
  }
  const accessNeedGroupData = accessRequestIri
    ? accessNeedGroupFromEmbedded(
        (await loadNeedBasedAccessRequest(accessRequestIri, ctx.session.fetch)).hasAccessNeedGroup
      )
    : undefined

  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }

  const snapshot = (): EmbeddedAuthorization => ({
    id: `urn:uuid:${ctx.session.randomUUID()}`,
    type: [INTEROP.AuthorizationStructure],
    grantee: authorization.grantee,
    hasAccessNeedGroup: authorization.accessNeedGroup,
  })

  if (structure.granted) {
    const group =
      accessNeedGroupData ??
      (await resolveAccessNeedGroup(structure.hasAccessNeedGroup, ctx.session.fetch))
    const nested = buildNestedDataAuthorizations(structure, group, ctx.webId)
    const dataAuthorizations = await generateDataAuthorizations(
      nested,
      ctx.webId,
      ctx.registrySet.hasAuthorizationRegistry,
      {
        fetch: ctx.session.fetch,
        randomUUID: ctx.session.randomUUID,
        identifierStrategies: ctx.session.identifierStrategies,
      }
    )
    const activity: Omit<AuthorizationGranted, 'id'> = {
      type: ['Activity', 'AuthorizationGranted'],
      actor: ctx.webId,
      target: ctx.registrySet.hasAuthorizationRegistry.id,
      ...(accessRequestIri ? { satisfiesAccessRequest: accessRequestIri } : {}),
      object: dataAuthorizations,
      createdAt: new Date().toISOString(),
    }
    const created = await ActivityRegistry.createActivity(
      activityRegistry,
      {
        fetch: ctx.session.fetch,
        randomUUID: ctx.session.randomUUID,
        identifierStrategies: ctx.session.identifierStrategies,
      },
      activity
    )
    return AuthorizationGrantedMessage.make({
      ids: dataAuthorizations.map((dataAuthorization) => IRI.make(dataAuthorization.id)),
      activityId: IRI.make(created.id),
    })
  }

  const activity: Omit<AuthorizationDenied, 'id'> = {
    type: ['Activity', 'AuthorizationDenied'],
    actor: ctx.webId,
    ...(accessRequestIri ? { satisfiesAccessRequest: accessRequestIri } : {}),
    object: snapshot(),
    createdAt: new Date().toISOString(),
  }
  const created = await ActivityRegistry.createActivity(
    activityRegistry,
    {
      fetch: ctx.session.fetch,
      randomUUID: ctx.session.randomUUID,
      identifierStrategies: ctx.session.identifierStrategies,
    },
    activity
  )
  return AuthorizationGrantedMessage.make({ ids: [], activityId: IRI.make(created.id) })
}

export async function archiveAccessRequest(
  ctx: ResolvedContext,
  request: string
): Promise<Schema.Type<typeof AccessRequestArchivedMessage>> {
  const transport = sparqlTransportFor(ctx)
  const open = await getOpenSentAccessRequests(transport)
  const target = open.find((r) => r.request === request)
  if (!target || target.grantedBy !== ctx.webId) {
    return AccessRequestArchivedMessage.make({ archived: false })
  }
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const activity: Omit<AccessRequestArchived, 'id'> = {
    type: ['Activity', 'AccessRequestArchived'],
    actor: ctx.webId,
    object: { id: request, type: [INTEROP.NeedBasedAccessRequest] },
    createdAt: new Date().toISOString(),
  }
  const created = await ActivityRegistry.createActivity(
    activityRegistry,
    {
      fetch: ctx.session.fetch,
      randomUUID: ctx.session.randomUUID,
      identifierStrategies: ctx.session.identifierStrategies,
    },
    activity
  )
  return AccessRequestArchivedMessage.make({
    archived: true,
    activityId: IRI.make(created.id),
  })
}
