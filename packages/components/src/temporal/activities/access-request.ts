import {
  ActivityRegistry,
  getAccessGrantsForGrantee,
  getOpenSentAccessRequests,
  localSparqlTransport,
} from '@janeirodigital/interop-authorization-agent'
import type { OpenSentAccessRequest } from '@janeirodigital/interop-authorization-agent'
import { dataModelContext } from '@janeirodigital/interop-data-model'
import type {
  EmbeddedNeedBasedAccessRequest,
  NeedBasedAccessRequestReceivedId,
  NeedBasedAccessRequestSentId,
  SocialAgentId,
} from '@janeirodigital/interop-data-model'
import type { AccessRequestGranted } from '@janeirodigital/interop-data-model'
import { INTEROP, withContext } from '@janeirodigital/interop-utils'

import { buildSessionManager } from '../../builders/sessionManager.js'
import { accessRequestsUrl } from '../../util/uriTemplates.js'

export interface ForwardNeedBasedAccessRequestInput {
  requester: SocialAgentId
  request: EmbeddedNeedBasedAccessRequest
  activity: NeedBasedAccessRequestSentId
}

export async function forwardNeedBasedAccessRequest(
  input: ForwardNeedBasedAccessRequestInput
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(input.requester.id)
  const endpoint = accessRequestsUrl(input.request.dataOwner)
  const wireContext = [
    'https://www.w3.org/ns/lws/v1',
    'http://www.w3.org/ns/odrl.jsonld',
    'https://www.w3.org/ns/solid/interop-context/v1',
  ]
  const policies: Array<Record<string, unknown>> = []
  const addNeed = (need: Record<string, unknown>, parentId?: string) => {
    const needId = need.id as string
    const action = (need.accessMode as Array<string>) ?? []
    const instances = (need.hasDataInstance as Array<string> | undefined) ?? []
    const registration = need.hasDataRegistration as string | undefined
    const shapeTree = need.registeredShapeTree as string | undefined
    const permission = (
      type: Array<string>,
      source: Array<string>,
      metadata: { registeredShapeTree?: string; hasDataRegistration?: string } = {}
    ) => {
      const permissionId = `urn:uuid:${crypto.randomUUID()}`
      const targetId = `urn:uuid:${crypto.randomUUID()}`
      return {
        uid: permissionId,
        assigner: input.request.grantedBy,
        assignee: input.request.grantee,
        action,
        target: {
          type,
          uid: targetId,
          owner: input.request.dataOwner,
          source,
          ...(metadata.registeredShapeTree
            ? { registeredShapeTree: metadata.registeredShapeTree }
            : {}),
          ...(metadata.hasDataRegistration
            ? { hasDataRegistration: metadata.hasDataRegistration }
            : {}),
        },
      }
    }
    const policy: Record<string, unknown> = {
      type: [
        'Request',
        'AccessNeed',
        need.required === INTEROP.AccessOptional ? 'AccessOptional' : 'AccessRequired',
      ],
      uid: needId,
      profile: 'AccessProfile',
      accessNeedGroup: input.request.hasAccessNeedGroup.id,
      ...(parentId ? { inheritsFromNeed: parentId } : {}),
    }
    if (instances.length) {
      policy.scopeOfGrant = 'SelectedFromRegistry'
      policy.permission = instances.map((instance) =>
        permission(['Asset'], [instance], {
          ...(shapeTree ? { registeredShapeTree: shapeTree } : {}),
          ...(registration ? { hasDataRegistration: registration } : {}),
        })
      )
    } else if (registration) {
      policy.scopeOfGrant = 'AllFromRegistry'
      policy.permission = [
        permission(
          ['AssetCollection', 'DataRegistration'],
          [registration],
          shapeTree ? { registeredShapeTree: shapeTree } : {}
        ),
      ]
    } else {
      policy.permission = [permission(['AssetCollection', 'st:ShapeTree'], [shapeTree])]
    }
    policies.push(policy)
    for (const child of (need.hasInheritingNeed as Array<Record<string, unknown>> | undefined) ??
      []) {
      addNeed(child, needId)
    }
  }
  for (const need of input.request.hasAccessNeedGroup.hasAccessNeed as Array<
    Record<string, unknown>
  >) {
    addNeed(need)
  }
  const response = await session.fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/ld+json',
    },
    body: JSON.stringify({
      '@context': wireContext,
      type: ['AccessRequest', 'NeedBasedAccessRequest'],
      access: policies,
    }),
  })
  if (response.status !== 202) {
    throw new Error(`expected 202 but received ${response.status} from ${endpoint}`)
  }
}

export interface MaterializeNeedBasedAccessRequestInput {
  dataOwner: SocialAgentId
  request: EmbeddedNeedBasedAccessRequest
  activity: NeedBasedAccessRequestReceivedId
}

export async function materializeNeedBasedAccessRequest(
  input: MaterializeNeedBasedAccessRequestInput
): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(input.dataOwner.id)
  const existing = await session.fetch(input.request.id, { method: 'HEAD' })
  if (existing.status === 200) {
    return
  }
  await session.createIdentifierResource(
    session.registrySet.hasAccessRequestRegistry.id,
    input.request.id,
    false,
    withContext(dataModelContext, input.request)
  )
}

export function matchGrantedRequests(
  requests: Array<OpenSentAccessRequest>,
  grants: Array<{
    grant: string
    grantedBy: string
    shapeTree: string
    scope?: string
    instances?: Array<string>
  }>
): Set<string> {
  const granted = new Set<string>()
  for (const r of requests) {
    const covered = r.shapeTrees.some((shapeTree) => {
      const matching = grants.filter(
        (g) => g.grantedBy === r.dataOwner && g.shapeTree === shapeTree
      )
      if (matching.length === 0) {
        return false
      }
      const requested = r.instancesByShapeTree?.[shapeTree] ?? []
      if (requested.length === 0) {
        return true
      }
      if (matching.some((g) => g.scope !== undefined && g.scope !== INTEROP.SelectedFromRegistry)) {
        return true
      }
      const available = new Set(matching.flatMap((g) => g.instances ?? []))
      return requested.every((instance) => available.has(instance))
    })
    if (covered) {
      granted.add(r.request)
    }
  }
  return granted
}

export interface DetectGrantedRequestsInput {
  requester: SocialAgentId
}

export async function detectGrantedRequests(input: DetectGrantedRequestsInput): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(input.requester.id)
  const transport = localSparqlTransport(session.sparqlEndpoint)
  const open = await getOpenSentAccessRequests(transport)
  if (open.length === 0) {
    return
  }
  const grants = await getAccessGrantsForGrantee(transport, input.requester.id)
  const matched = matchGrantedRequests(open, grants)
  if (matched.size === 0) {
    return
  }
  const registry = session.registrySet.hasActivityRegistry
  if (!registry) {
    return
  }
  for (const request of open) {
    if (!matched.has(request.request)) {
      continue
    }
    const activity: Omit<AccessRequestGranted, 'id'> = {
      type: ['Activity', 'AccessRequestGranted'],
      actor: input.requester.id,
      object: { id: request.request, type: [INTEROP.NeedBasedAccessRequest] },
      createdAt: new Date().toISOString(),
    }
    await ActivityRegistry.createActivity(
      registry,
      {
        fetch: session.fetch,
        randomUUID: session.randomUUID,
        identifierStrategies: session.identifierStrategies,
      },
      activity
    )
  }
}
