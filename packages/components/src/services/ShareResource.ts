import { accessForResource, scopeFacts } from '@janeirodigital/interop-authorization-agent'
import type {
  DataInstanceFacts,
  ShareContextFacts,
  ShareDataInstanceStructure,
  WhoHasAccess,
} from '@janeirodigital/interop-authorization-agent'
import {
  ActivityRegistry,
  computeChildren,
  loadDataInstance,
  accessNeedGroup as resolveAccessNeedGroup,
} from '@janeirodigital/interop-authorization-agent'
import {
  ClientIdDocument,
  DataRegistration,
  ShapeTree,
  isBlob,
  labelFromNode,
} from '@janeirodigital/interop-data-model'
import type {
  AccessNeedData,
  AccessNeedGroupData,
  AuthorizationGranted,
  DataAuthorizationData,
  DataInstanceData,
  DataRegistrationData,
  EmbeddedNeedBasedAccessRequest,
  NeedBasedAccessRequestGroup,
  NeedBasedAccessRequestSent,
  RoleData,
} from '@janeirodigital/interop-data-model'
const loadShapeTree = loader(ShapeTree.fromJsonLd)
const loadClientIdDocument = loader(ClientIdDocument.fromJsonLd)

import { INTEROP, loader, pickLanguage } from '@janeirodigital/interop-utils'
import { IRI, NeedBasedAccessRequestSentMessage, Resource } from '@janeirodigital/sai-api-messages'
import type {
  ShareAuthorization,
  ShareAuthorizationConfirmation,
} from '@janeirodigital/sai-api-messages'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import { ownStorageOf } from './Context.js'
import { fetchPeerDocument, peerInstanceNode, peerRegistrationOfInstance } from './peerData.js'
import {
  getDataAuthorization,
  containingContainer,
  contextPod,
  getDataRegistration,
  getRole,
  listContained,
  listRegistrationsByShapeTrees,
  sparqlTransportFor,
  sparqlTransportForPod,
} from './queries/org.js'
import { listSocialAgentRegistrations } from './SocialAgentRegistry.js'

export function whoHasAccessMatching(
  authorizations: Array<DataAuthorizationData>,
  resource: DataInstanceFacts,
  ownerWebId: string,
  roles: Array<RoleData> = []
): WhoHasAccess {
  return accessForResource(authorizations, resource, ownerWebId, scopeFacts(roles, authorizations))
}

export function agentsWithAccessMatching(
  authorizations: Array<DataAuthorizationData>,
  resource: DataInstanceFacts,
  ownerWebId: string,
  roles: Array<RoleData> = []
): Array<string> {
  return whoHasAccessMatching(authorizations, resource, ownerWebId, roles).agents.map(
    ({ agent }) => agent
  )
}

async function orgWhoHasAccess(
  ctx: ResolvedContext,
  resource: DataInstanceFacts
): Promise<WhoHasAccess> {
  const transport = sparqlTransportFor(ctx)
  const authorizationIris = await listContained(
    transport,
    ctx.registrySet.hasAuthorizationRegistry.id
  )
  const authorizations = await Promise.all(
    authorizationIris.map((iri) => getDataAuthorization(transport, iri))
  )
  const roleIris = ctx.registrySet.hasRoleRegistry?.id
    ? await listContained(transport, ctx.registrySet.hasRoleRegistry.id)
    : []
  const roles = (await Promise.all(roleIris.map((iri) => getRole(transport, iri)))).filter(
    (role): role is RoleData => Boolean(role)
  )
  const access = whoHasAccessMatching(authorizations, resource, ctx.webId, roles)
  const registered = new Set(
    (await listSocialAgentRegistrations(ctx)).map((registration) => registration.registeredAgent)
  )
  return {
    agents: access.agents.filter(({ agent }) => registered.has(agent)),
    roles: access.roles,
  }
}

async function orgContextDataInstance(
  ctx: ResolvedContext,
  iri: string,
  lang: string
): Promise<DataInstanceData> {
  const located = await peerRegistrationOfInstance(ctx, iri)
  const registrationIri = (await containingContainer(ctx, iri)) ?? located?.id
  if (!registrationIri) {
    throw new Error(`cannot resolve the data registration of ${iri}`)
  }
  const storage = located?.storage ?? ownStorageOf(ctx, registrationIri) ?? registrationIri
  const registration = await DataRegistration.fromJsonLd(
    await fetchPeerDocument(ctx, storage, registrationIri),
    registrationIri
  )
  const shapeTree = await loadShapeTree(registration.registeredShapeTree, ctx.session.fetch)
  const node = await peerInstanceNode(ctx, storage, iri, shapeTree)
  return {
    id: iri,
    shapeTreeIri: registration.registeredShapeTree,
    label: labelFromNode(node),
    isBlob: isBlob(shapeTree),
    dataRegistration: registration,
    children: await computeChildren(node, shapeTree, ctx.session.fetch, lang),
  }
}

export const getResource = async (ctx: ResolvedContext, id: string, lang: string) => {
  const resource = await (ctx.webId === ctx.userWebId
    ? loadDataInstance(id, ctx.session.fetch, undefined, lang)
    : orgContextDataInstance(ctx, id, lang))
  if (!resource) {
    throw new Error(`Resource not found: ${id}`)
  }
  const shapeTree = await loadShapeTree(resource.shapeTreeIri, ctx.session.fetch)
  const shapeTreeDescription = await ShapeTree.getDescription(shapeTree, lang, ctx.session.fetch)
  const access = await orgWhoHasAccess(ctx, resource)
  return Resource.make({
    id: IRI.make(resource.id),
    label: resource.label,
    shapeTree: {
      id: IRI.make(resource.shapeTreeIri),
      label: pickLanguage(shapeTreeDescription?.label, lang),
    },
    accessGrantedTo: access.agents.map(({ agent }) => IRI.make(agent)),
    accessGrantedViaRoles: access.roles.map(({ role, label, members }) => ({
      role: IRI.make(role),
      label: pickLanguage(label, lang) ?? role,
      members: members.map((member) => IRI.make(member)),
    })),
    children: resource.children.map((child) => ({
      shapeTree: {
        id: IRI.make(child.shapeTree.id),
        label: child.shapeTree.label,
      },
      count: child.count,
    })),
  })
}

async function orgShareFacts(
  ctx: ResolvedContext,
  structure: ShareDataInstanceStructure
): Promise<ShareContextFacts> {
  const registrationIri = await containingContainer(ctx, structure.resource)
  if (!registrationIri) {
    throw new Error(`cannot resolve the data registration of ${structure.resource}`)
  }
  const podUrl = contextPod(ctx, registrationIri)
  if (!podUrl) {
    throw new Error(`cannot read the data pod of ${registrationIri}`)
  }
  const dataRegistration = await getDataRegistration(
    sparqlTransportForPod(ctx, podUrl),
    registrationIri
  )

  const registrations = new Map<string, DataRegistrationData>()
  const shapeTrees = [...new Set(structure.children.map(({ shapeTree }) => shapeTree))]
  if (shapeTrees.length > 0) {
    const dataRegistryIri = dataRegistration.partOf
    if (!dataRegistryIri) {
      throw new Error(
        `data registration ${dataRegistration.id} has no containing data registry (lws:partOf)`
      )
    }
    const transport = sparqlTransportForPod(ctx, contextPod(ctx, dataRegistryIri) ?? podUrl)
    for (const iri of await listRegistrationsByShapeTrees(transport, dataRegistryIri, shapeTrees)) {
      const registration = await getDataRegistration(transport, iri)
      if (!registrations.has(registration.registeredShapeTree)) {
        registrations.set(registration.registeredShapeTree, registration)
      }
    }
  }

  const dataInstance: DataInstanceFacts = {
    id: structure.resource,
    shapeTreeIri: dataRegistration.registeredShapeTree,
    dataRegistration,
  }
  const access = await orgWhoHasAccess(ctx, dataInstance)
  return {
    dataInstance,
    registrations,
    agentsWithAccess: new Set([
      ...access.agents.map(({ agent }) => agent),
      ...access.roles.flatMap(({ members }) => members),
    ]),
  }
}

export async function shareContextFacts(
  ctx: ResolvedContext,
  structure: ShareDataInstanceStructure
): Promise<ShareContextFacts | undefined> {
  return ctx.webId === ctx.userWebId ? undefined : orgShareFacts(ctx, structure)
}

export const shareResource = async (
  ctx: ResolvedContext,
  shareAuthorization: Schema.Type<typeof ShareAuthorization>
): Promise<Schema.Type<typeof ShareAuthorizationConfirmation>> => {
  const structure: ShareDataInstanceStructure = {
    applicationId: shareAuthorization.applicationId,
    resource: shareAuthorization.resource,
    agents: [...shareAuthorization.agents],
    accessMode: [...shareAuthorization.accessMode],
    children: shareAuthorization.children.map((child) => ({
      shapeTree: child.shapeTree,
      accessMode: [...child.accessMode],
    })),
  }
  const facts = await shareContextFacts(ctx, structure)
  const recorded = await ctx.session.buildShareDataAuthorizations(
    structure,
    ctx.webId,
    ctx.registrySet,
    facts
  )

  const clientIdDocument = await loadClientIdDocument(
    shareAuthorization.applicationId,
    ctx.session.fetch
  )

  if (recorded.length > 0) {
    const activityRegistry = ctx.registrySet.hasActivityRegistry
    if (!activityRegistry) {
      throw new Error('activity registry not found in registry set')
    }
    const activity: Omit<AuthorizationGranted, 'id'> = {
      type: ['Activity', 'AuthorizationGranted'],
      actor: ctx.webId,
      target: ctx.registrySet.hasAuthorizationRegistry.id,
      object: recorded,
      createdAt: new Date().toISOString(),
    }
    await ActivityRegistry.createActivity(
      activityRegistry,
      {
        fetch: ctx.session.fetch,
        randomUUID: ctx.session.randomUUID,
        identifierStrategies: ctx.session.identifierStrategies,
      },
      activity
    )
  }

  return {
    callbackEndpoint: clientIdDocument.callbackEndpoint,
  }
}

async function recordAccessRequest(
  ctx: ResolvedContext,
  request: { dataOwner: string; hasAccessNeedGroup: NeedBasedAccessRequestGroup }
): Promise<Schema.Type<typeof NeedBasedAccessRequestSentMessage>> {
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const object: EmbeddedNeedBasedAccessRequest = {
    id: `urn:uuid:${ctx.session.randomUUID()}`,
    type: [INTEROP.NeedBasedAccessRequest],
    grantee: ctx.webId,
    grantedBy: ctx.webId,
    dataOwner: request.dataOwner,
    hasAccessNeedGroup: request.hasAccessNeedGroup,
  }
  const activity: Omit<NeedBasedAccessRequestSent, 'id'> = {
    type: ['Activity', 'NeedBasedAccessRequestSent'],
    actor: ctx.webId,
    object,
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
  return NeedBasedAccessRequestSentMessage.make({
    accepted: true,
    activityId: IRI.make(created.id),
  })
}

function needToEmbedded(need: AccessNeedData): Record<string, unknown> {
  return {
    id: need.id,
    type: need.type,
    registeredShapeTree: need.registeredShapeTree,
    required: need.required ? INTEROP.AccessRequired : INTEROP.AccessOptional,
    accessMode: need.accessMode,
    ...(need.hasDataInstance?.length ? { hasDataInstance: need.hasDataInstance } : {}),
    ...(need.hasDataRegistration ? { hasDataRegistration: need.hasDataRegistration } : {}),
    hasInheritingNeed: need.children.map(needToEmbedded),
  }
}

export async function requestAccessUsingApplicationNeeds(
  ctx: ResolvedContext,
  applicationIri: string,
  webId: string
): Promise<Schema.Type<typeof NeedBasedAccessRequestSentMessage>> {
  const clientIdDocument = await loadClientIdDocument(applicationIri, ctx.session.fetch)
  if (!clientIdDocument.hasAccessNeedGroup) {
    throw new Error('application client-id document has no access need group')
  }
  const group: AccessNeedGroupData = await resolveAccessNeedGroup(
    clientIdDocument.hasAccessNeedGroup,
    ctx.session.fetch
  )
  const embedded: NeedBasedAccessRequestGroup = {
    id: group.id,
    type: group.type,
    hasAccessNeed: group.accessNeeds.map(needToEmbedded),
  }
  return recordAccessRequest(ctx, { dataOwner: webId, hasAccessNeedGroup: embedded })
}

export async function requestAccessUsingAccessNeeds(
  ctx: ResolvedContext,
  dataOwner: string,
  hasAccessNeedGroup: unknown
): Promise<Schema.Type<typeof NeedBasedAccessRequestSentMessage>> {
  return recordAccessRequest(ctx, {
    dataOwner,
    hasAccessNeedGroup: hasAccessNeedGroup as NeedBasedAccessRequestGroup,
  })
}
