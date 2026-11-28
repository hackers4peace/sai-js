import { replaceAdminGrantLinks } from '@janeirodigital/interop-authorization-agent'
import {
  getRegistryGrants,
  localSparqlTransport,
} from '@janeirodigital/interop-authorization-agent'
import type {
  AdminAuthorizationData,
  AgentId,
  EmbeddedAdminAuthorization,
  SocialAgentId,
} from '@janeirodigital/interop-data-model'
import {
  AdminAuthorization,
  accessGrantAcrJsonLd,
  grantContext,
  grantGrantee,
  rewriteFullAdminAccess,
} from '@janeirodigital/interop-data-model'
import type { OdrlPolicy } from '@janeirodigital/interop-data-model'
import {
  CONTEXT,
  ACCESS_ACTIONS,
  INTEROP,
  LWS,
  discoverAccessResource,
  discoverAuthorizationAgent,
  fetchJsonLd,
  getAcl,
  putJsonLd,
  withContext,
} from '@janeirodigital/interop-utils'

import { buildSessionManager } from '../../builders/sessionManager.js'

export type AdminGrantData = {
  id?: string
  type: Array<string>
  storage: string
  access: Array<OdrlPolicy>
  grantedBy: string
  dataOwner: string
  scopeOfAdminGrant: string
}

function adminAccess(assignee: string, storage: string, owner: string): Array<OdrlPolicy> {
  const policyId = `urn:uuid:${crypto.randomUUID()}`
  const permissionId = `urn:uuid:${crypto.randomUUID()}`
  const targetId = `urn:uuid:${crypto.randomUUID()}`
  return [
    {
      id: policyId,
      uid: policyId,
      type: ['http://www.w3.org/ns/odrl/2/Agreement'],
      profile: CONTEXT.AccessProfile,
      permission: [
        {
          id: permissionId,
          uid: permissionId,
          assigner: owner,
          assignee,
          action: [ACCESS_ACTIONS.read],
          target: {
            id: targetId,
            uid: targetId,
            owner,
            storage,
            type: ['http://www.w3.org/ns/odrl/2/AssetCollection', LWS.Storage],
            source: [storage],
          },
        },
      ],
    },
  ]
}

export interface AdminActivityInput {
  webId: SocialAgentId
  admin: AgentId
  activityId?: string
}

export interface AdminGrantsData {
  registrySetGrant: AdminGrantData
  dataRegistryGrants: Array<AdminGrantData>
}

export async function recordAdminAuthorizationAtId(payload: {
  webId: SocialAgentId
  authorization: EmbeddedAdminAuthorization
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const existing = await fetchJsonLd(payload.authorization.id, session.fetch).catch(
    (): undefined => undefined
  )
  if (existing) {
    return
  }
  const data: AdminAuthorizationData = {
    id: payload.authorization.id,
    type: [INTEROP.AdminAuthorization],
    grantee: payload.authorization.grantee,
    grantedBy: payload.authorization.grantedBy,
    scopeOfAuthorization: payload.authorization.scopeOfAuthorization,
  }
  await session.createIdentifierResource(
    session.registrySet.hasAuthorizationRegistry.id,
    payload.authorization.id,
    false,
    AdminAuthorization.toJsonLd(data)
  )
}

export async function deleteAdminAuthorizationAtId(payload: {
  webId: SocialAgentId
  authorization: EmbeddedAdminAuthorization
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const existing = await fetchJsonLd(payload.authorization.id, session.fetch).catch(
    (): undefined => undefined
  )
  if (!existing) {
    return
  }
  await session.deleteAdminAuthorization(payload.authorization.id)
}

export async function buildAdminGrants(payload: {
  webId: SocialAgentId
  admin: AgentId
}): Promise<AdminGrantsData> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registry = session.registrySet.hasGrantRegistry

  const registryStorage = session.registrySet.id
  const registrySetGrant: AdminGrantData = {
    id: await session.mintIdentifier(registry.id),
    type: [INTEROP.AdminGrant, LWS.AccessGrant],
    storage: registryStorage,
    access: adminAccess(payload.admin.id, registryStorage, payload.webId.id),
    grantedBy: payload.webId.id,
    dataOwner: payload.webId.id,
    scopeOfAdminGrant: INTEROP.RegistrySet,
  }

  const dataRegistryGrants: Array<AdminGrantData> = []
  for (const dataRegistry of session.registrySet.hasDataRegistry) {
    dataRegistryGrants.push({
      id: await session.mintIdentifier(registry.id),
      type: [INTEROP.AdminGrant, LWS.AccessGrant],
      storage: dataRegistry.id,
      access: adminAccess(payload.admin.id, dataRegistry.id, payload.webId.id),
      grantedBy: payload.webId.id,
      dataOwner: payload.webId.id,
      scopeOfAdminGrant: INTEROP.DataRegistry,
    })
  }
  return { registrySetGrant, dataRegistryGrants }
}

export async function storeAdminGrant(grant: AdminGrantData): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(grant.dataOwner)
  await session.createIdentifierResource(
    session.registrySet.hasGrantRegistry.id,
    grant.id,
    false,
    withContext(grantContext, {
      id: grant.id,
      type: grant.type,
      scopeOfAdminGrant: grant.scopeOfAdminGrant,
      access: grant.access,
    })
  )
}

export async function createAdminGrantAcr(payload: { grant: AdminGrantData }): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.grant.dataOwner)
  const grantee = grantGrantee(payload.grant) ?? ''
  const uasId = await discoverAuthorizationAgent(grantee, fetch)
  if (!uasId) {
    throw new Error(`no authorization agent for admin: ${grantee}`)
  }

  const headResponse = await session.fetch(payload.grant.id, {
    method: 'HEAD',
  })
  const acrId = getAcl(headResponse.headers.get('link'))
  if (!acrId) {
    throw new Error(`no acl link on admin grant: ${payload.grant.id}`)
  }

  await putJsonLd(
    acrId,
    session.fetch,
    accessGrantAcrJsonLd({
      acr: acrId,
      resource: payload.grant.id,
      owner: {
        agent: session.webId,
        client: session.agentId,
      },
      peer: {
        agent: grantee,
        client: uasId,
      },
    })
  )
}

export async function replaceAdminGrantLink(payload: {
  webId: SocialAgentId
  admin: AgentId
  grantIds: Array<string>
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registration = await session.findSocialAgentRegistration(payload.admin.id)
  if (!registration) {
    throw new Error(`social agent registration for admin ${payload.admin.id} not found`)
  }
  await replaceAdminGrantLinks(registration, session.fetch, payload.grantIds)
}

export async function findAdminGrants(payload: {
  webId: SocialAgentId
  admin: AgentId
}): Promise<Array<{ id: string; type: Array<string> }>> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  const registry = session.registrySet.hasGrantRegistry
  const grants = await getRegistryGrants(localSparqlTransport(session.sparqlEndpoint), registry.id)
  return grants
    .filter((grant) => grant.type.includes(CONTEXT.AdminGrant))
    .filter((grant) => grantGrantee(grant) === payload.admin.id)
    .map((grant) => ({ id: grant.id, type: grant.type }))
}

export async function deleteAdminGrants(payload: {
  webId: SocialAgentId
  grants: Array<{ id: string; type: Array<string> }>
}): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)
  for (const grant of payload.grants) {
    const headResponse = await session.fetch(grant.id, { method: 'HEAD' })
    if (headResponse.ok) {
      const acrId = getAcl(headResponse.headers.get('link'))
      if (acrId) {
        const acrResponse = await session.fetch(acrId, { method: 'DELETE' })
        if (!acrResponse.ok && acrResponse.status !== 404) {
          throw new Error(`failed to delete admin grant acr: ${acrResponse.status}`)
        }
      }
    }
    const response = await session.fetch(grant.id, { method: 'DELETE' })
    if (!response.ok && response.status !== 404) {
      throw new Error(`failed to delete admin grant: ${response.status}`)
    }
  }
}

export async function syncAdminAcr(payload: { webId: SocialAgentId }): Promise<void> {
  const manager = buildSessionManager()
  const session = await manager.getSession(payload.webId.id)

  const admins = await session.adminAuthorizations(session.registrySet.hasAuthorizationRegistry)

  const matchers: Array<{ agent: string; client: string }> = []
  for (const admin of admins) {
    const uasId = await discoverAuthorizationAgent(admin.grantee, fetch)
    if (!uasId) {
      throw new Error(`no authorization agent for admin: ${admin.grantee}`)
    }
    matchers.push({ agent: admin.grantee, client: uasId })
  }

  const acrId = await discoverAccessResource(session.registrySet.id, session.fetch)
  if (!acrId) {
    throw new Error(`no acl link on registry set: ${session.registrySet.id}`)
  }

  const doc = await fetchJsonLd(acrId, session.fetch)
  await putJsonLd(acrId, session.fetch, rewriteFullAdminAccess(doc, acrId, matchers))
}
