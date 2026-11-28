import type { LanguageMap } from '@janeirodigital/interop-utils'

import type { NeedBasedAccessRequestGroup } from './access-request.ts'
import type { DataAuthorizationData } from './data-authorization.ts'
import type { RoleData } from './role.ts'
import type { SocialAgentInvitationData } from './social-agent-invitation.ts'

type ActivityBase = {
  id: string
  target: string
  createdAt: string
}

export type EmbeddedSocialAgentInvitation = {
  id: string
  type: Array<string>
  capabilityUrl: string
  label: LanguageMap
  note?: string
}

export type EmbeddedSocialAgentRegistration = {
  id: string
  type: Array<string>
  registeredAgent: string
  label: LanguageMap
  note?: string
}

export type EmbeddedNeedBasedAccessRequest = {
  id: string
  type: Array<string>
  grantee: string
  grantedBy: string
  dataOwner: string
  hasAccessNeedGroup: NeedBasedAccessRequestGroup
}

export type InvitationAccepted = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'InvitationAccepted', 'as:Accept']
  actor: string
  object: EmbeddedSocialAgentInvitation
}

export type InvitationAcceptedId = {
  id: string
  type: InvitationAccepted['type']
}

export type NeedBasedAccessRequestSent = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'NeedBasedAccessRequestSent']
  actor: string
  object: EmbeddedNeedBasedAccessRequest
}

export type NeedBasedAccessRequestSentId = {
  id: string
  type: NeedBasedAccessRequestSent['type']
}

export type NeedBasedAccessRequestReceived = ActivityBase & {
  type: ['Activity', 'NeedBasedAccessRequestReceived']
  actor: string
  object: EmbeddedNeedBasedAccessRequest
}

export type NeedBasedAccessRequestReceivedId = {
  id: string
  type: NeedBasedAccessRequestReceived['type']
}

export type EmbeddedAccessRequestRef = {
  id: string
  type: Array<string>
}

export type AccessRequestGranted = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AccessRequestGranted']
  actor: string
  object: EmbeddedAccessRequestRef
}

export type AccessRequestArchived = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AccessRequestArchived']
  actor: string
  object: EmbeddedAccessRequestRef
}

export type InvitationCreated = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'InvitationCreated', 'as:Create']
  actor: string
  object: CreateInvitationPojo
}

export type CreateInvitationPojo = Omit<
  SocialAgentInvitationData,
  'capabilityUrl' | 'registeredAgent'
>

export type InvitationCreatedId = {
  id: string
  type: InvitationCreated['type']
}

export type AgentRegistrationAdded = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AgentRegistrationAdded', 'as:Add']
  actor: string
  object: EmbeddedSocialAgentRegistration
}

export type AgentRegistrationAddedId = {
  id: string
  type: AgentRegistrationAdded['type']
}

export type AdminAuthorizationGranted = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AdminAuthorizationGranted']
  actor: string
  object: EmbeddedAdminAuthorization
}

export type AdminAuthorizationGrantedId = {
  id: string
  type: AdminAuthorizationGranted['type']
}

export type EmbeddedAdminAuthorization = {
  id: string
  type: Array<string>
  grantee: string
  grantedBy: string
  scopeOfAuthorization: string
}

export type AdminAuthorizationRevoked = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AdminAuthorizationRevoked']
  actor: string
  object: EmbeddedAdminAuthorization
}

export type AdminAuthorizationRevokedId = {
  id: string
  type: AdminAuthorizationRevoked['type']
}

export type EmbeddedAuthorization = {
  id: string
  type: Array<string>
  grantee: string
  hasAccessNeedGroup?: string
}

export type AuthorizationGranted = ActivityBase & {
  type: ['Activity', 'AuthorizationGranted']
  actor: string
  satisfiesAccessRequest?: string
  target: string
  object: Array<DataAuthorizationData>
}

export type AuthorizationGrantedId = {
  id: string
  type: AuthorizationGranted['type']
}

export type AuthorizationDenied = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AuthorizationDenied']
  actor: string
  satisfiesAccessRequest?: string
  object: EmbeddedAuthorization
}

export type DataAuthorizationRef = {
  id: string
  type: Array<string>
}

export type AuthorizationRevoked = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'AuthorizationRevoked']
  actor: string
  object: Array<DataAuthorizationRef>
  grantee: string
}

export type RoleMembershipChanged = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'RoleMembershipChanged', 'as:Update']
  actor: string
  object: RoleData
}

export type RoleMembershipChangedId = {
  id: string
  type: RoleMembershipChanged['type']
}

export type RoleCreated = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'RoleCreated', 'as:Add']
  actor: string
  object: RoleData
}

export type RoleCreatedId = {
  id: string
  type: RoleCreated['type']
}

export type RoleDeleted = Omit<ActivityBase, 'target'> & {
  type: ['Activity', 'RoleDeleted']
  actor: string
  object: RoleData
}

export type RoleDeletedId = {
  id: string
  type: RoleDeleted['type']
}

export type DelegatedGrantsUpdated = ActivityBase & {
  type: ['Activity', 'DelegatedGrantsUpdated']
  actor: string
  target: string
  object: string
}

export type ActivityCompleted = ActivityBase & {
  type: ['Activity', 'ActivityCompleted']
}

export type ActivityData =
  | InvitationAccepted
  | InvitationCreated
  | AgentRegistrationAdded
  | AccessRequestGranted
  | AccessRequestArchived
  | NeedBasedAccessRequestReceived
  | NeedBasedAccessRequestSent
  | AdminAuthorizationGranted
  | AdminAuthorizationRevoked
  | AuthorizationGranted
  | AuthorizationDenied
  | AuthorizationRevoked
  | RoleMembershipChanged
  | RoleDeleted
  | RoleCreated
  | DelegatedGrantsUpdated
  | ActivityCompleted

export function isActivityClass(activity: ActivityData, cls: string): boolean {
  return (activity.type as ReadonlyArray<string>).includes(cls)
}
