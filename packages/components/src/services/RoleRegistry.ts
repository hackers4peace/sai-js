import { ActivityRegistry } from '@janeirodigital/interop-authorization-agent'
import { Role as RoleModel } from '@janeirodigital/interop-data-model'
import type {
  RoleCreated,
  RoleData,
  RoleDeleted,
  RoleMembershipChanged,
} from '@janeirodigital/interop-data-model'
const loadRole = loader(RoleModel.fromJsonLd)

import { INTEROP, loader, pickLanguage } from '@janeirodigital/interop-utils'
import {
  IRI,
  Role,
  RoleCreatedMessage,
  RoleDeletedMessage,
  RoleMembershipChangedMessage,
} from '@janeirodigital/sai-api-messages'
import type { Schema } from 'effect/Schema'

import type { ResolvedContext } from './Context.js'
import { getRole, listContained, sparqlTransportFor } from './queries/org.js'

export const getRoles = async (ctx: ResolvedContext, lang: string) => {
  const transport = sparqlTransportFor(ctx)
  const iris = await listContained(transport, ctx.registrySet.hasRoleRegistry.id)
  const registrations = (await Promise.all(iris.map((iri) => getRole(transport, iri)))).filter(
    (role): role is RoleData => role !== undefined
  )
  return registrations.map((registration) =>
    Role.make({
      id: IRI.make(registration.id),
      label: pickLanguage(registration.label, lang) ?? '',
      members: (registration.members ?? []).map((m) => IRI.make(m)),
    })
  )
}

export const createRole = async (
  ctx: ResolvedContext,
  label: string,
  members: ReadonlyArray<Schema.Type<typeof IRI>>
): Promise<Schema.Type<typeof RoleCreatedMessage>> => {
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const roleId = await ctx.session.mintIdentifier(ctx.registrySet.hasRoleRegistry.id)
  const object: RoleData = {
    id: roleId,
    type: [INTEROP.Role],
    label: { '@none': label },
    members: [...members],
  }
  const activity: Omit<RoleCreated, 'id'> = {
    type: ['Activity', 'RoleCreated', 'as:Add'],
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
  return RoleCreatedMessage.make({
    id: IRI.make(roleId),
    label,
    members: [...members],
    activityId: IRI.make(created.id),
  })
}

export const updateRole = async (
  ctx: ResolvedContext,
  id: Schema.Type<typeof IRI>,
  label: string,
  members: ReadonlyArray<Schema.Type<typeof IRI>>
): Promise<Schema.Type<typeof RoleMembershipChangedMessage>> => {
  await loadRole(id, ctx.session.fetch)
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const object: RoleData = {
    id,
    type: [INTEROP.Role],
    label: { '@none': label },
    members: [...members],
  }
  const activity: Omit<RoleMembershipChanged, 'id'> = {
    type: ['Activity', 'RoleMembershipChanged', 'as:Update'],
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
  return RoleMembershipChangedMessage.make({
    id,
    label,
    members: [...members],
    activityId: IRI.make(created.id),
  })
}

export const deleteRole = async (
  ctx: ResolvedContext,
  id: Schema.Type<typeof IRI>
): Promise<Schema.Type<typeof RoleDeletedMessage>> => {
  const roleData = await loadRole(id, ctx.session.fetch)
  const activityRegistry = ctx.registrySet.hasActivityRegistry
  if (!activityRegistry) {
    throw new Error('activity registry not found in registry set')
  }
  const activity: Omit<RoleDeleted, 'id'> = {
    type: ['Activity', 'RoleDeleted'],
    actor: ctx.webId,
    object: {
      id,
      type: [INTEROP.Role],
      label: roleData.label,
      members: roleData.members,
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
  return RoleDeletedMessage.make({ id, activityId: IRI.make(created.id) })
}
