import { ActivityRegistry } from '@janeirodigital/interop-authorization-agent'
import type {
  AdminAuthorizationGranted,
  AdminAuthorizationRevoked,
} from '@janeirodigital/interop-data-model'
import { INTEROP } from '@janeirodigital/interop-utils'
import {
  AdminAuthorizationGrantedMessage,
  AdminAuthorizationRevokedMessage,
  IRI,
} from '@janeirodigital/sai-api-messages'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import {
  findAdminAuthorization,
  getAdminAuthorizations,
  sparqlTransportFor,
} from './queries/org.js'
import { findSocialAgentRegistrationInContext } from './SocialAgentRegistry.js'

export const addAdmin = async (
  ctx: ResolvedContext,
  webId: Schema.Type<typeof IRI>
): Promise<Schema.Type<typeof AdminAuthorizationGrantedMessage>> => {
  const registration = await findSocialAgentRegistrationInContext(ctx, webId)
  if (!registration) {
    throw new Error(`Social Agent Registration for ${webId} not found`)
  }

  const authorizationRegistry = ctx.registrySet.hasAuthorizationRegistry
  const existing = await findAdminAuthorization(
    sparqlTransportFor(ctx),
    authorizationRegistry.id,
    webId
  )
  if (existing) {
    throw new Error(`Admin Authorization for ${webId} already exists`)
  }

  const authorizationId = await ctx.session.mintIdentifier(authorizationRegistry.id)

  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const activity: Omit<AdminAuthorizationGranted, 'id'> = {
    type: ['Activity', 'AdminAuthorizationGranted'],
    actor: ctx.webId,
    object: {
      id: authorizationId,
      type: [INTEROP.AdminAuthorization],
      grantee: webId,
      grantedBy: ctx.webId,
      scopeOfAuthorization: INTEROP.All,
    },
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
  return AdminAuthorizationGrantedMessage.make({
    id: IRI.make(authorizationId),
    activityId: IRI.make(created.id),
  })
}

export const removeAdmin = async (
  ctx: ResolvedContext,
  webId: Schema.Type<typeof IRI>
): Promise<Schema.Type<typeof AdminAuthorizationRevokedMessage>> => {
  const registration = await findSocialAgentRegistrationInContext(ctx, webId)
  if (!registration) {
    throw new Error(`Social Agent Registration for ${webId} not found`)
  }

  const authorizationRegistry = ctx.registrySet.hasAuthorizationRegistry
  const existing = await findAdminAuthorization(
    sparqlTransportFor(ctx),
    authorizationRegistry.id,
    webId
  )
  if (!existing) {
    throw new Error(`Admin Authorization for ${webId} not found`)
  }

  const count = (await getAdminAuthorizations(sparqlTransportFor(ctx), authorizationRegistry.id))
    .length
  if (ctx.webId !== ctx.userWebId && count === 1) {
    throw new Error('can not remove the last admin')
  }

  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const activity: Omit<AdminAuthorizationRevoked, 'id'> = {
    type: ['Activity', 'AdminAuthorizationRevoked'],
    actor: ctx.webId,
    object: {
      id: existing.id,
      type: existing.type,
      grantee: existing.grantee,
      grantedBy: existing.grantedBy,
      scopeOfAuthorization: existing.scopeOfAuthorization,
    },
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
  return AdminAuthorizationRevokedMessage.make({
    id: IRI.make(existing.id),
    activityId: IRI.make(created.id),
  })
}
