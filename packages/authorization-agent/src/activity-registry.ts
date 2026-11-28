import {
  DATA_AUTHORIZATION_TERMS,
  DataAuthorizationFromFramedNode,
  dataModelContext,
} from '@janeirodigital/interop-data-model'
import type {
  ActivityData,
  ActivityRegistryData,
  FramedDataAuthorization,
  CreateInvitationPojo,
  EmbeddedAccessRequestRef,
  EmbeddedAdminAuthorization,
  EmbeddedAuthorization,
  EmbeddedNeedBasedAccessRequest,
  EmbeddedSocialAgentInvitation,
  EmbeddedSocialAgentRegistration,
  RoleData,
} from '@janeirodigital/interop-data-model'
import {
  AS,
  INTEROP,
  fetchJsonLd,
  frameNodes,
  frameNode,
  createResource,
  mintResource,
  withContext,
} from '@janeirodigital/interop-utils'
import type { LanguageMap, WhatwgFetch } from '@janeirodigital/interop-utils'

import { graphDoc, listContained } from './sparql.ts'
import type { SparqlTransport } from './sparql.ts'
import type { DataModelDependencies } from './types.ts'

const ACTIVITY_TERMS = [
  'target',
  'createdAt',
  'actor',
  'object',
  'satisfiesAccessRequest',
  'grantee',
] as const

const AUTHORIZATION_GRANTED_TERMS: ReadonlyArray<string> = [
  ...ACTIVITY_TERMS,
  ...DATA_AUTHORIZATION_TERMS,
]

export async function getActivityIris(
  data: ActivityRegistryData,
  transport: SparqlTransport
): Promise<Array<string>> {
  return listContained(transport, data.id)
}

export async function createActivity(
  data: ActivityRegistryData,
  deps: DataModelDependencies,
  activity: Omit<ActivityData, 'id'>
): Promise<ActivityData> {
  const iri = await mintResource(data.id, deps)
  const doc = withContext(dataModelContext, { ...activity, id: iri })
  await createResource(data.id, iri, deps, false, doc)
  return { ...activity, id: iri } as ActivityData
}

function docHasClass(doc: unknown, classIri: string): boolean {
  const term = classIri.split(/[#/]/).pop()
  const nodes = Array.isArray(doc) ? doc : [doc]
  return nodes.some((node) => {
    const raw = (node as Record<string, unknown>)?.['@type']
    const types = typeof raw === 'string' ? [raw] : ((raw as Array<string> | undefined) ?? [])
    return types.some((type) => type === classIri || type === term)
  })
}

const NEED_BASED_CLASSES = [
  INTEROP.NeedBasedAccessRequestSent,
  INTEROP.NeedBasedAccessRequestReceived,
]

async function frameActivity(doc: unknown, id: string): Promise<Record<string, unknown>> {
  if (NEED_BASED_CLASSES.some((cls) => docHasClass(doc, cls))) {
    return frameNode(doc, dataModelContext, id, {
      terms: ACTIVITY_TERMS,
      overrides: {
        object: {
          '@embed': '@always',
          hasAccessNeedGroup: {
            '@embed': '@always',
            hasAccessNeed: {
              '@embed': '@always',
              hasInheritingNeed: { '@embed': '@always' },
            },
          },
        },
      },
    })
  }
  return frameNode(doc, dataModelContext, id, {
    terms: ACTIVITY_TERMS,
    overrides: { object: { '@embed': '@always' } },
  })
}

function asString(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (value && typeof value === 'object') {
    const node = value as { id?: unknown; '@id'?: unknown }
    if (typeof node.id === 'string') {
      return node.id
    }
    if (typeof node['@id'] === 'string') {
      return node['@id']
    }
  }
  return ''
}

function asStringArray(value: unknown): Array<string> {
  if (value === undefined || value === null) {
    return []
  }
  return (Array.isArray(value) ? value : [value]).map(asString)
}

function embeddedLabel(value: unknown): LanguageMap {
  if (isLanguageMap(value)) {
    return value
  }
  const entries = Array.isArray(value) ? value : [value]
  const map: LanguageMap = {}
  for (const entry of entries) {
    if (typeof entry === 'string') {
      map['@none'] = entry
    } else if (entry && typeof entry === 'object') {
      const v = entry as { '@value'?: unknown; '@language'?: unknown }
      if (typeof v['@value'] === 'string') {
        const lang = typeof v['@language'] === 'string' ? v['@language'] : '@none'
        map[lang] = v['@value']
      }
    }
  }
  return map
}

function isLanguageMap(value: unknown): value is LanguageMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  const keys = Object.keys(candidate)
  return (
    keys.length > 0 &&
    keys.every((key) =>
      key.startsWith('@') ? key === '@none' : typeof candidate[key] === 'string'
    )
  )
}

const ASV_ACTIVITY_TYPES = new Set(['as:Accept', 'as:Create', 'as:Add', 'as:Update'])

const ACTIVITY_CLASSES = new Set([
  'InvitationAccepted',
  'InvitationCreated',
  'NeedBasedAccessRequestSent',
  'NeedBasedAccessRequestReceived',
  'AgentRegistrationAdded',
  'AdminAuthorizationGranted',
  'AdminAuthorizationRevoked',
  'AuthorizationGranted',
  'AuthorizationDenied',
  'AccessRequestGranted',
  'AccessRequestArchived',
  'AuthorizationRevoked',
  'RoleCreated',
  'RoleMembershipChanged',
  'RoleDeleted',
  'DelegatedGrantsUpdated',
  'ActivityCompleted',
])

const STORAGE_TYPE_PREFIXES = ['http://www.w3.org/ns/ldp#', 'https://www.w3.org/ns/lws#']

function activityClass(type: Array<string>): string {
  const known = type.find((t) => ACTIVITY_CLASSES.has(t))
  if (known) {
    return known
  }
  return (
    type.find((t) => t !== 'Activity' && !ASV_ACTIVITY_TYPES.has(t) && !isStorageType(t)) ??
    'Activity'
  )
}

function isStorageType(type: string): boolean {
  return STORAGE_TYPE_PREFIXES.some((prefix) => type.startsWith(prefix))
}

function activityType(type: Array<string>): Array<string> {
  const meaningful = type.filter((candidate) => !isStorageType(candidate))
  return [...new Set(['Activity', activityClass(meaningful), ...meaningful])]
}

export async function loadActivity(id: string, fetch: WhatwgFetch): Promise<ActivityData> {
  return frameActivityData(await fetchJsonLd(id, fetch), id)
}

export async function getActivity(transport: SparqlTransport, id: string): Promise<ActivityData> {
  return frameActivityData(await graphDoc(transport, id), id)
}

async function authorizationGrantedActivity(doc: unknown, id: string): Promise<ActivityData> {
  const objectIds = objectIris(doc, id)
  const framed = await frameNodes(
    doc,
    dataModelContext,
    [id, ...objectIds],
    AUTHORIZATION_GRANTED_TERMS,
    {
      object: { '@embed': '@never' },
    }
  )
  const byId = new Map(framed.map((node) => [node.id, node]))
  const node = byId.get(id)
  if (!node) {
    throw new Error(`activity ${id} not found in framed output`)
  }
  const missing = objectIds.filter((objectId) => !byId.has(objectId))
  if (missing.length > 0) {
    throw new Error(`activity ${id} references missing object(s): ${missing.join(', ')}`)
  }
  return {
    id,
    target: asString(node.target),
    createdAt: asString(node.createdAt),
    type: activityType(node.type ?? []) as ['Activity', 'AuthorizationGranted'],
    actor: asString(node.actor),
    satisfiesAccessRequest:
      node.satisfiesAccessRequest === undefined ? undefined : asString(node.satisfiesAccessRequest),
    object: objectIds.map((objectId) =>
      DataAuthorizationFromFramedNode(byId.get(objectId) as unknown as FramedDataAuthorization)
    ),
  }
}

function objectIris(doc: unknown, id: string): Array<string> {
  const nodes = (Array.isArray(doc) ? doc : [doc]) as Array<Record<string, unknown>>
  const node = nodes.find((candidate) => (candidate['@id'] ?? candidate.id) === id) ?? nodes[0]
  return asStringArray(node?.[AS.object] ?? node?.object).filter((iri) => iri !== '')
}

async function frameActivityData(doc: unknown, id: string): Promise<ActivityData> {
  if (docHasClass(doc, INTEROP.AuthorizationGranted)) {
    return authorizationGrantedActivity(doc, id)
  }
  const node = await frameActivity(doc, id)
  const type = activityType((node.type as Array<string> | undefined) ?? [])
  const cls = activityClass(type)
  const base = {
    id,
    target: asString(node.target),
    createdAt: asString(node.createdAt),
  }
  const actor = asString(node.actor)
  switch (cls) {
    case 'InvitationAccepted':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'InvitationAccepted', 'as:Accept'],
        actor,
        object: {
          id: asString((node.object as EmbeddedSocialAgentInvitation)?.id),
          type: asStringArray((node.object as EmbeddedSocialAgentInvitation)?.type),
          capabilityUrl: asString((node.object as EmbeddedSocialAgentInvitation)?.capabilityUrl),
          label: embeddedLabel((node.object as EmbeddedSocialAgentInvitation)?.label),
          note:
            (node.object as EmbeddedSocialAgentInvitation)?.note === undefined
              ? undefined
              : asString((node.object as EmbeddedSocialAgentInvitation)?.note),
        },
      }
    case 'InvitationCreated':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'InvitationCreated', 'as:Create'],
        actor,
        object: {
          id: asString((node.object as CreateInvitationPojo)?.id),
          type: asStringArray((node.object as CreateInvitationPojo)?.type),
          label: embeddedLabel((node.object as CreateInvitationPojo)?.label),
          note:
            (node.object as CreateInvitationPojo)?.note === undefined
              ? undefined
              : asString((node.object as CreateInvitationPojo)?.note),
        },
      }
    case 'NeedBasedAccessRequestSent': {
      const embedded = node.object as EmbeddedNeedBasedAccessRequest | undefined
      const group = embedded?.hasAccessNeedGroup
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'NeedBasedAccessRequestSent'],
        actor,
        object: {
          id: asString(embedded?.id),
          type: asStringArray(embedded?.type),
          grantee: asString(embedded?.grantee),
          grantedBy: asString(embedded?.grantedBy),
          dataOwner: asString(embedded?.dataOwner),
          hasAccessNeedGroup: {
            id: asString(group),
            type: asStringArray(group?.type),
            hasAccessNeed: group?.hasAccessNeed ?? [],
          },
        },
      }
    }
    case 'NeedBasedAccessRequestReceived': {
      const embedded = node.object as EmbeddedNeedBasedAccessRequest | undefined
      const group = embedded?.hasAccessNeedGroup
      return {
        ...base,
        type: type as ['Activity', 'NeedBasedAccessRequestReceived'],
        actor,
        object: {
          id: asString(embedded?.id),
          type: asStringArray(embedded?.type),
          grantee: asString(embedded?.grantee),
          grantedBy: asString(embedded?.grantedBy),
          dataOwner: asString(embedded?.dataOwner),
          hasAccessNeedGroup: {
            id: asString(group),
            type: asStringArray(group?.type),
            hasAccessNeed: group?.hasAccessNeed ?? [],
          },
        },
      }
    }
    case 'AgentRegistrationAdded':
      return {
        ...base,
        type: type as ['Activity', 'AgentRegistrationAdded', 'as:Add'],
        actor,
        object: {
          id: asString((node.object as EmbeddedSocialAgentRegistration)?.id),
          type: asStringArray((node.object as EmbeddedSocialAgentRegistration)?.type),
          registeredAgent: asString(
            (node.object as EmbeddedSocialAgentRegistration)?.registeredAgent
          ),
          label: embeddedLabel((node.object as EmbeddedSocialAgentRegistration)?.label),
          note:
            (node.object as EmbeddedSocialAgentRegistration)?.note === undefined
              ? undefined
              : asString((node.object as EmbeddedSocialAgentRegistration)?.note),
        },
      }
    case 'AdminAuthorizationGranted':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'AdminAuthorizationGranted'],
        actor,
        object: {
          id: asString((node.object as EmbeddedAdminAuthorization)?.id),
          type: asStringArray((node.object as EmbeddedAdminAuthorization)?.type),
          grantee: asString((node.object as EmbeddedAdminAuthorization)?.grantee),
          grantedBy: asString((node.object as EmbeddedAdminAuthorization)?.grantedBy),
          scopeOfAuthorization: asString(
            (node.object as EmbeddedAdminAuthorization)?.scopeOfAuthorization
          ),
        },
      }
    case 'AdminAuthorizationRevoked':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'AdminAuthorizationRevoked'],
        actor,
        object: {
          id: asString((node.object as EmbeddedAdminAuthorization)?.id),
          type: asStringArray((node.object as EmbeddedAdminAuthorization)?.type),
          grantee: asString((node.object as EmbeddedAdminAuthorization)?.grantee),
          grantedBy: asString((node.object as EmbeddedAdminAuthorization)?.grantedBy),
          scopeOfAuthorization: asString(
            (node.object as EmbeddedAdminAuthorization)?.scopeOfAuthorization
          ),
        },
      }
    case 'AuthorizationDenied': {
      const embedded = node.object as EmbeddedAuthorization | undefined
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'AuthorizationDenied'],
        actor,
        satisfiesAccessRequest:
          node.satisfiesAccessRequest === undefined
            ? undefined
            : asString(node.satisfiesAccessRequest),
        object: {
          id: asString(embedded?.id),
          type: asStringArray(embedded?.type),
          grantee: asString(embedded?.grantee),
          hasAccessNeedGroup: embedded?.hasAccessNeedGroup
            ? asString(embedded?.hasAccessNeedGroup)
            : undefined,
        },
      }
    }
    case 'AccessRequestGranted': {
      const embedded = node.object as EmbeddedAccessRequestRef | undefined
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'AccessRequestGranted'],
        actor,
        object: {
          id: asString(embedded?.id),
          type: asStringArray(embedded?.type),
        },
      }
    }
    case 'AccessRequestArchived': {
      const embedded = node.object as EmbeddedAccessRequestRef | undefined
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'AccessRequestArchived'],
        actor,
        object: {
          id: asString(embedded?.id),
          type: asStringArray(embedded?.type),
        },
      }
    }
    case 'AuthorizationRevoked': {
      const refs = (Array.isArray(node.object) ? node.object : [node.object])
        .map((ref) => ({
          id: asString(ref),
          type: asStringArray((ref as { type?: unknown })?.type),
        }))
        .filter((ref) => ref.id)
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'AuthorizationRevoked'],
        actor,
        object: refs,
        grantee: asString(node.grantee),
      }
    }
    case 'RoleCreated':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'RoleCreated', 'as:Add'],
        actor,
        object: {
          id: asString((node.object as RoleData)?.id),
          type: asStringArray((node.object as RoleData)?.type),
          label: embeddedLabel((node.object as RoleData)?.label),
          members: asStringArray((node.object as RoleData)?.members),
        },
      }
    case 'RoleMembershipChanged':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'RoleMembershipChanged', 'as:Update'],
        actor,
        object: {
          id: asString((node.object as RoleData)?.id),
          type: asStringArray((node.object as RoleData)?.type),
          label: embeddedLabel((node.object as RoleData)?.label),
          members: asStringArray((node.object as RoleData)?.members),
        },
      }
    case 'RoleDeleted':
      return {
        id,
        createdAt: asString(node.createdAt),
        type: type as ['Activity', 'RoleDeleted'],
        actor,
        object: {
          id: asString((node.object as RoleData)?.id),
          type: asStringArray((node.object as RoleData)?.type),
          label: embeddedLabel((node.object as RoleData)?.label),
          members: asStringArray((node.object as RoleData)?.members),
        },
      }
    case 'DelegatedGrantsUpdated':
      return {
        ...base,
        type: type as ['Activity', 'DelegatedGrantsUpdated'],
        actor,
        object: asString(node.object),
      }
    case 'ActivityCompleted':
      return { ...base, type: type as ['Activity', 'ActivityCompleted'] }
    default:
      throw new Error(`unknown activity class: ${JSON.stringify(type)}`)
  }
}

export async function createCompletion(
  data: ActivityRegistryData,
  deps: DataModelDependencies,
  completedId: string
): Promise<void> {
  const iri = await mintResource(data.id, deps)
  const doc = withContext(dataModelContext, {
    id: iri,
    type: ['Activity', 'ActivityCompleted'],
    target: completedId,
    createdAt: new Date().toISOString(),
  })
  await createResource(data.id, iri, deps, false, doc)
}

export async function getActivityCompletions(
  data: ActivityRegistryData,
  transport: SparqlTransport
): Promise<Array<{ completion: string; target?: string }>> {
  const iris = await getActivityIris(data, transport)
  if (iris.length === 0) {
    return []
  }
  const values = iris.map((iri) => `<${iri}>`).join(' ')
  const bindings = await transport.fetchBindings(
    `SELECT ?activity ?target WHERE {
  VALUES ?activity { ${values} }
  GRAPH ?g { ?activity a <${INTEROP.ActivityCompleted}> }
  OPTIONAL { GRAPH ?h { ?activity <${AS.target}> ?target } }
}`
  )
  return bindings.map((binding) => ({
    completion: binding.activity.value,
    target: binding.target?.value,
  }))
}

export async function getCompletedActivityIris(
  data: ActivityRegistryData,
  transport: SparqlTransport
): Promise<Array<string>> {
  const completions = await getActivityCompletions(data, transport)
  return completions
    .map((completion) => completion.target)
    .filter((target): target is string => target !== undefined)
}
