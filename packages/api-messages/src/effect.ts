import { Rpc, RpcGroup } from '@effect/rpc'
import { Context, Effect, pipe } from 'effect'
import * as S from 'effect/Schema'
import type { PushSubscription } from 'web-push'

export const IRI = pipe(S.String, S.brand('IRI'))
export type IRI = S.Schema.Type<typeof IRI>

export const Scopes = {
  Inherited: 'Inherited',
  All: 'All',
  AllFromAgent: 'AllFromAgent',
  AllFromRole: 'AllFromRole',
  AllFromRegistry: 'AllFromRegistry',
  SelectedFromRegistry: 'SelectedFromRegistry',
} as const

export type Scopes = (typeof Scopes)[keyof typeof Scopes]

export const AccessModes = {
  Read: 'http://www.w3.org/ns/odrl/2/read',
  Modify: 'http://www.w3.org/ns/odrl/2/modify',
  Create: 'https://www.w3.org/ns/lws#create',
  Delete: 'http://www.w3.org/ns/odrl/2/delete',
} as const

export const WebPushSubscription = S.Struct({
  endpoint: S.String,
  keys: S.Struct({
    p256dh: S.String,
    auth: S.String,
  }),
})

export const Application = S.Struct({
  id: IRI,
  name: S.String,
  logo: S.optional(S.String),
  callbackEndpoint: S.optional(S.String),
  accessNeedGroup: S.String,
})

export const ApplicationList = S.Array(Application)

export const UnregisteredApplication = S.Struct({
  id: IRI,
  name: S.String,
  logo: S.optional(S.String),
  callbackEndpoint: S.optional(S.String),
  accessNeedGroup: S.String,
})

const accessNeedFields = {
  id: IRI,
  label: S.String,
  description: S.optional(S.String),
  required: S.optional(S.Boolean),
  access: S.Array(IRI),
  shapeTree: S.Struct({
    id: IRI,
    label: S.String,
  }),
  parent: S.optional(IRI),
  dataInstances: S.optional(S.Array(IRI)),
  dataRegistration: S.optional(IRI),
}

interface AccessNeed extends S.Struct.Type<typeof accessNeedFields> {
  readonly children?: ReadonlyArray<AccessNeed>
}

interface AccessNeedEncoded extends S.Struct.Encoded<typeof accessNeedFields> {
  readonly children?: ReadonlyArray<AccessNeedEncoded>
}

export const AccessNeed = S.Struct({
  ...accessNeedFields,
  children: S.optional(
    S.Array(S.suspend((): S.Schema<AccessNeed, AccessNeedEncoded> => AccessNeed))
  ),
})

export const AccessNeedGroup = S.Struct({
  id: IRI,
  label: S.String,
  description: S.optional(S.String),
  required: S.optional(S.Boolean),
  needs: S.Array(AccessNeed),
  descriptionLanguages: S.Array(S.String),
  lang: S.String,
})

export const DataRegistration = S.Struct({
  id: IRI,
  shapeTree: S.String,
  dataRegistry: S.optional(S.String),
  count: S.optional(S.Number),
  label: S.optional(S.String),
})

export const DataOwner = S.Struct({
  id: IRI,
  label: S.String,
  dataRegistrations: S.Array(DataRegistration),
})

export const AuthorizationData = S.Struct({
  id: IRI,
  accessNeedGroup: AccessNeedGroup,
  dataOwners: S.Array(DataOwner),
})

export const ShapeTree = S.Struct({
  id: IRI,
  label: S.String,
})

export const ChildInfo = S.Struct({
  count: S.Int,
  shapeTree: ShapeTree,
})

export const RoleWithAccess = S.Struct({
  role: IRI,
  label: S.String,
  members: S.Array(IRI),
})

export const Resource = S.Struct({
  id: IRI,
  label: S.optional(S.String),
  shapeTree: ShapeTree,
  children: S.Array(ChildInfo),
  accessGrantedTo: S.Array(IRI),
  accessGrantedViaRoles: S.Array(RoleWithAccess),
})

export const SocialAgent = S.Struct({
  id: IRI,
  label: S.String,
  note: S.optional(S.String),
  accessRequestsReceived: S.Array(IRI),
  accessRequestsSent: S.Array(IRI),
  accessGrant: S.optional(S.String),
  admin: S.Boolean,
  adminOf: S.Boolean,
})

export const SocialAgentList = S.Array(SocialAgent)

export const Role = S.Struct({
  id: IRI,
  label: S.String,
  members: S.Array(IRI),
})

export const RoleList = S.Array(Role)

export const SocialAgentInvitation = S.Struct({
  id: IRI,
  label: S.String,
  note: S.optional(S.String),
  capabilityUrl: S.String,
})

export const SocialAgentInvitationList = S.Array(SocialAgentInvitation)

export const InvitationAcceptedMessage = S.Struct({
  accepted: S.Boolean,
  activityId: IRI,
})

export const NeedBasedAccessRequestSentMessage = S.Struct({
  accepted: S.Boolean,
  activityId: IRI,
})

export const AccessRequestArchivedMessage = S.Struct({
  archived: S.Boolean,
  activityId: S.optional(IRI),
})

export const InvitationCreatedMessage = S.Struct({
  accepted: S.Boolean,
  id: IRI,
  activityId: IRI,
  label: S.String,
  note: S.optional(S.String),
})

export const RoleMembershipChangedMessage = S.Struct({
  id: IRI,
  label: S.String,
  members: S.Array(IRI),
  activityId: IRI,
})

export const RoleDeletedMessage = S.Struct({
  id: IRI,
  activityId: IRI,
})

export const RoleCreatedMessage = S.Struct({
  id: IRI,
  label: S.String,
  members: S.Array(IRI),
  activityId: IRI,
})

export const AdminAuthorizationGrantedMessage = S.Struct({
  id: IRI,
  activityId: IRI,
})

export const AdminAuthorizationRevokedMessage = S.Struct({
  id: IRI,
  activityId: IRI,
})

const activityBaseFields = {
  id: S.String,
  target: S.String,
  createdAt: S.String,
}

export const EmbeddedSocialAgentInvitation = S.Struct({
  id: S.String,
  type: S.Array(S.String),
  capabilityUrl: S.String,
  label: S.Record({ key: S.String, value: S.String }),
  note: S.optional(S.String),
})

export const EmbeddedSocialAgentRegistration = S.Struct({
  id: S.String,
  type: S.Array(S.String),
  registeredAgent: S.String,
  label: S.Record({ key: S.String, value: S.String }),
  note: S.optional(S.String),
})

export const EmbeddedNeedBasedAccessRequest = S.Struct({
  id: S.String,
  type: S.Array(S.String),
  grantee: S.String,
  grantedBy: S.String,
  dataOwner: S.String,
  hasAccessNeedGroup: S.Unknown,
})

export const NeedBasedAccessRequestSent = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('NeedBasedAccessRequestSent')),
  actor: S.String,
  object: EmbeddedNeedBasedAccessRequest,
})

export const NeedBasedAccessRequestReceived = S.Struct({
  id: S.String,
  target: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('NeedBasedAccessRequestReceived')),
  actor: S.String,
  object: EmbeddedNeedBasedAccessRequest,
})

export const InvitationAccepted = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('InvitationAccepted'), S.Literal('as:Accept')),
  actor: S.String,
  object: EmbeddedSocialAgentInvitation,
})

export const InvitationCreated = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('InvitationCreated'), S.Literal('as:Create')),
  actor: S.String,
  object: S.Struct({
    id: S.String,
    type: S.Array(S.String),
    label: S.Record({ key: S.String, value: S.String }),
    note: S.optional(S.String),
  }),
})

export const AgentRegistrationAdded = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('AgentRegistrationAdded'), S.Literal('as:Add')),
  actor: S.String,
  object: EmbeddedSocialAgentRegistration,
})

export const EmbeddedAdminAuthorization = S.Struct({
  id: S.String,
  type: S.Array(S.String),
  grantee: S.String,
  grantedBy: S.String,
  scopeOfAuthorization: S.String,
})

export const AdminAuthorizationGranted = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('AdminAuthorizationGranted')),
  actor: S.String,
  object: EmbeddedAdminAuthorization,
})

export const AdminAuthorizationRevoked = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('AdminAuthorizationRevoked')),
  actor: S.String,
  object: EmbeddedAdminAuthorization,
})

export const EmbeddedAuthorization = S.Struct({
  id: S.String,
  type: S.Array(S.String),
  grantee: S.String,
  hasAccessNeedGroup: S.optional(S.String),
})

export const EmbeddedDataAuthorization = S.Struct({
  id: S.String,
  type: S.Array(S.String),
  grantee: S.String,
  grantedBy: S.String,
  registeredShapeTree: S.String,
  scopeOfAuthorization: S.String,
  dataOwner: S.optional(S.String),
  hasDataRegistration: S.optional(S.String),
  satisfiesAccessNeed: S.optional(S.String),
  inheritsFromAuthorization: S.optional(S.String),
  accessMode: S.Array(S.String),
  hasDataInstance: S.optional(S.Array(S.String)),
  hasInheritingAuthorization: S.optional(S.Array(S.String)),
})

export const AuthorizationGranted = S.Struct({
  ...activityBaseFields,
  type: S.Tuple(S.Literal('Activity'), S.Literal('AuthorizationGranted')),
  actor: S.String,
  object: S.Array(EmbeddedDataAuthorization),
})

export const AuthorizationGrantedMessage = S.Struct({
  ids: S.Array(IRI),
  activityId: IRI,
})

export const DataAuthorizationRef = S.Struct({
  id: S.String,
  type: S.Array(S.String),
})

export const AuthorizationRevoked = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('AuthorizationRevoked')),
  actor: S.String,
  object: S.Array(DataAuthorizationRef),
  grantee: S.String,
})

export const AuthorizationRevokedMessage = S.Struct({
  activityId: S.optional(IRI),
  authorizations: S.Array(IRI),
})

export const AuthorizationDenied = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('AuthorizationDenied')),
  actor: S.String,
  object: EmbeddedAuthorization,
})

export const RoleMembershipChanged = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('RoleMembershipChanged'), S.Literal('as:Update')),
  actor: S.String,
  object: S.Struct({
    id: S.String,
    type: S.Array(S.String),
    label: S.Record({ key: S.String, value: S.String }),
    members: S.Array(S.String),
  }),
})

export const RoleCreated = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('RoleCreated'), S.Literal('as:Add')),
  actor: S.String,
  object: S.Struct({
    id: S.String,
    type: S.Array(S.String),
    label: S.Record({ key: S.String, value: S.String }),
    members: S.Array(S.String),
  }),
})

export const RoleDeleted = S.Struct({
  id: S.String,
  createdAt: S.String,
  type: S.Tuple(S.Literal('Activity'), S.Literal('RoleDeleted')),
  actor: S.String,
  object: S.Struct({
    id: S.String,
    type: S.Array(S.String),
    label: S.Record({ key: S.String, value: S.String }),
    members: S.Array(S.String),
  }),
})

export const DelegatedGrantsUpdated = S.Struct({
  ...activityBaseFields,
  type: S.Tuple(S.Literal('Activity'), S.Literal('DelegatedGrantsUpdated')),
  actor: S.String,
  target: S.String,
  object: S.String,
})

export const ActivityCompleted = S.Struct({
  ...activityBaseFields,
  type: S.Tuple(S.Literal('Activity'), S.Literal('ActivityCompleted')),
})

export const DataRegistry = S.Struct({
  id: IRI,
  label: S.String,
  registrations: S.Array(DataRegistration),
})

export const DataRegistryList = S.Array(DataRegistry)

export const DataInstance = S.Struct({
  id: IRI,
  label: S.String,
})

export const DataInstanceList = S.Array(DataInstance)

export const ShareAuthorization = S.Struct({
  applicationId: IRI,
  resource: IRI,
  agents: S.Array(IRI),
  accessMode: S.Array(IRI),
  children: S.Array(
    S.Struct({
      shapeTree: IRI,
      accessMode: S.Array(IRI),
    })
  ),
})

export const ShareAuthorizationConfirmation = S.Struct({
  callbackEndpoint: S.String,
})

export const BaseAuthorization = S.Struct({
  grantee: IRI,
  accessNeedGroup: IRI,
})

export const DataAuthorization = S.Struct({
  accessNeed: IRI,
  scope: S.Enums(Scopes),
  dataOwner: S.optional(IRI),
  dataRegistration: S.optional(IRI),
  dataInstances: S.optional(S.Array(IRI)),
})

export const GrantedAuthorization = S.Struct({
  ...BaseAuthorization.fields,
  dataAuthorizations: S.Array(DataAuthorization),
  granted: S.Literal(true),
})

export const DeniedAuthorization = S.Struct({
  ...BaseAuthorization.fields,
  granted: S.Literal(false),
})

export const Authorization = S.Union(GrantedAuthorization, DeniedAuthorization)

export const RecordedDataAuthorization = S.Struct({
  id: IRI,
  grantee: IRI,
  grantedBy: IRI,
  registeredShapeTree: IRI,
  scopeOfAuthorization: IRI,
  dataOwner: S.optional(IRI),
  hasDataRegistration: S.optional(IRI),
  satisfiesAccessNeed: S.optional(IRI),
  inheritsFromAuthorization: S.optional(IRI),
  accessMode: S.Array(IRI),
  hasDataInstance: S.optional(S.Array(IRI)),
  hasInheritingAuthorization: S.optional(S.Array(IRI)),
  shapeTreeLabel: S.String,
})

export const AccessAuthorization = S.Array(RecordedDataAuthorization)
export const AuthorizationList = AccessAuthorization

export class GetWebId extends S.TaggedRequest<GetWebId>()('GetWebId', {
  failure: S.Never,
  success: S.String,
  payload: {},
}) {}

export class CheckHandle extends S.TaggedRequest<CheckHandle>()('CheckHandle', {
  failure: S.Never,
  success: S.Boolean,
  payload: { handle: S.String },
}) {}

export class BootstrapAccount extends S.TaggedRequest<BootstrapAccount>()('BootstrapAccount', {
  failure: S.Never,
  success: S.String,
  payload: { handle: S.String },
}) {}

export class RegisterPushSubscription extends S.TaggedRequest<RegisterPushSubscription>()(
  'RegisterPushSubscription',
  {
    failure: S.Never,
    success: S.Void,
    payload: {
      subscription: WebPushSubscription,
    },
  }
) {}

export class ListApplications extends S.TaggedRequest<ListApplications>()('ListApplications', {
  failure: S.Never,
  success: ApplicationList,
  payload: { context: IRI },
}) {}

export class GetUnregisteredApplication extends S.TaggedRequest<GetUnregisteredApplication>()(
  'GetUnregisteredApplication',
  {
    failure: S.Never,
    success: UnregisteredApplication,
    payload: { id: IRI },
  }
) {}

export class GetAuthoriaztionData extends S.TaggedRequest<GetAuthoriaztionData>()(
  'GetAuthoriaztionData',
  {
    failure: S.Never,
    success: AuthorizationData,
    payload: {
      agentId: IRI,
      lang: S.String,
      accessNeedGroupIri: S.optional(IRI),
      accessRequestIri: S.optional(IRI),
      context: IRI,
    },
  }
) {}

export class ListAuthorizations extends S.TaggedRequest<ListAuthorizations>()(
  'ListAuthorizations',
  {
    failure: S.Never,
    success: AuthorizationList,
    payload: { grantee: IRI, lang: S.String, context: IRI },
  }
) {}

export class GetResource extends S.TaggedRequest<GetResource>()('GetResource', {
  failure: S.Never,
  success: Resource,
  payload: {
    id: IRI,
    lang: S.String,
    context: IRI,
  },
}) {}

export class ListSocialAgents extends S.TaggedRequest<ListSocialAgents>()('ListSocialAgents', {
  failure: S.Never,
  success: SocialAgentList,
  payload: {
    lang: S.String,
    context: IRI,
  },
}) {}

export class ListSocialAgentInvitations extends S.TaggedRequest<ListSocialAgentInvitations>()(
  'ListSocialAgentInvitations',
  {
    failure: S.Never,
    success: SocialAgentInvitationList,
    payload: {
      lang: S.String,
      context: IRI,
    },
  }
) {}

export class ListRoles extends S.TaggedRequest<ListRoles>()('ListRoles', {
  failure: S.Never,
  success: RoleList,
  payload: {
    lang: S.String,
    context: IRI,
  },
}) {}

export class CreateRole extends S.TaggedRequest<CreateRole>()('CreateRole', {
  failure: S.Never,
  success: RoleCreatedMessage,
  payload: {
    label: S.String,
    members: S.Array(IRI),
    context: IRI,
  },
}) {}

export class UpdateRole extends S.TaggedRequest<UpdateRole>()('UpdateRole', {
  failure: S.Never,
  success: RoleMembershipChangedMessage,
  payload: {
    id: IRI,
    label: S.String,
    members: S.Array(IRI),
    context: IRI,
  },
}) {}

export class DeleteRole extends S.TaggedRequest<DeleteRole>()('DeleteRole', {
  failure: S.Never,
  success: RoleDeletedMessage,
  payload: {
    id: IRI,
    context: IRI,
  },
}) {}

export class ListDataRegistries extends S.TaggedRequest<ListDataRegistries>()(
  'ListDataRegistries',
  {
    failure: S.Never,
    success: DataRegistryList,
    payload: {
      agentId: IRI,
      lang: S.String,
      context: IRI,
    },
  }
) {}

export class ListDataInstances extends S.TaggedRequest<ListDataInstances>()('ListDataInstances', {
  failure: S.Never,
  success: DataInstanceList,
  payload: {
    agentId: IRI,
    registrationId: IRI,
    context: IRI,
  },
}) {}

export class RequestAccessUsingApplicationNeeds extends S.TaggedRequest<RequestAccessUsingApplicationNeeds>()(
  'RequestAccessUsingApplicationNeeds',
  {
    failure: S.Never,
    success: NeedBasedAccessRequestSentMessage,
    payload: {
      applicationId: IRI,
      agentId: IRI,
      context: IRI,
    },
  }
) {}

export class RequestAccessUsingAccessNeeds extends S.TaggedRequest<RequestAccessUsingAccessNeeds>()(
  'RequestAccessUsingAccessNeeds',
  {
    failure: S.Never,
    success: NeedBasedAccessRequestSentMessage,
    payload: {
      dataOwner: IRI,
      hasAccessNeedGroup: S.Unknown,
      context: IRI,
    },
  }
) {}

export class ArchiveAccessRequest extends S.TaggedRequest<ArchiveAccessRequest>()(
  'ArchiveAccessRequest',
  {
    failure: S.Never,
    success: AccessRequestArchivedMessage,
    payload: {
      request: IRI,
      context: IRI,
    },
  }
) {}

export class CreateInvitation extends S.TaggedRequest<CreateInvitation>()('CreateInvitation', {
  failure: S.Never,
  success: InvitationCreatedMessage,
  payload: {
    lang: S.String,
    label: S.String,
    note: S.optional(S.String),
    context: IRI,
  },
}) {}

export class AcceptInvitation extends S.TaggedRequest<AcceptInvitation>()('AcceptInvitation', {
  failure: S.Never,
  success: InvitationAcceptedMessage,
  payload: {
    lang: S.String,
    capabilityUrl: S.String,
    label: S.String,
    note: S.optional(S.String),
    context: IRI,
  },
}) {}

export class ShareResource extends S.TaggedRequest<ShareResource>()('ShareResource', {
  failure: S.Never,
  success: ShareAuthorizationConfirmation,
  payload: {
    authorization: ShareAuthorization,
    context: IRI,
  },
}) {}

export class AuthorizeApp extends S.TaggedRequest<AuthorizeApp>()('AuthorizeApp', {
  failure: S.Never,
  success: AuthorizationGrantedMessage,
  payload: {
    authorization: Authorization,
    accessRequestIri: S.optional(IRI),
    context: IRI,
  },
}) {}

export const AuthorizationRevocationFailure = S.Union(
  S.Struct({ code: S.Literal('unauthorized'), authorizations: S.Array(IRI) }),
  S.Struct({ code: S.Literal('empty-selection') }),
  S.Struct({ code: S.Literal('not-a-data-authorization'), authorization: IRI }),
  S.Struct({ code: S.Literal('mixed-grantee'), authorizations: S.Array(IRI) })
)
export type AuthorizationRevocationFailure = S.Schema.Type<typeof AuthorizationRevocationFailure>

export class RevokeAuthorizations extends S.TaggedRequest<RevokeAuthorizations>()(
  'RevokeAuthorizations',
  {
    failure: AuthorizationRevocationFailure,
    success: AuthorizationRevokedMessage,
    payload: {
      authorizations: S.Array(IRI),
      context: IRI,
    },
  }
) {}

export class AddAdmin extends S.TaggedRequest<AddAdmin>()('AddAdmin', {
  failure: S.Never,
  success: AdminAuthorizationGrantedMessage,
  payload: { webId: IRI, context: IRI },
}) {}

export class RemoveAdmin extends S.TaggedRequest<RemoveAdmin>()('RemoveAdmin', {
  failure: S.Never,
  success: AdminAuthorizationRevokedMessage,
  payload: { webId: IRI, context: IRI },
}) {}

export class SaiService extends Context.Tag('SaiService')<
  SaiService,
  {
    readonly getWebId: () => Effect.Effect<S.Schema.Type<typeof S.String>>
    readonly checkHandle: (handle: string) => Effect.Effect<S.Schema.Type<typeof S.Boolean>>
    readonly bootstrapAccount: (handle: string) => Effect.Effect<S.Schema.Type<typeof S.String>>
    readonly registerPushSubscription: (
      subscription: PushSubscription
    ) => Effect.Effect<S.Schema.Type<typeof S.Void>>
    readonly getApplications: (context: IRI) => Effect.Effect<S.Schema.Type<typeof ApplicationList>>
    readonly getUnregisteredApplication: (
      id: IRI
    ) => Effect.Effect<S.Schema.Type<typeof UnregisteredApplication>>
    readonly getAuthorizationData: (
      agentId: IRI,
      lang: string,
      accessNeedGroupIri: IRI | undefined,
      accessRequestIri: IRI | undefined,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof AuthorizationData>>
    readonly getAuthorizations: (
      grantee: IRI,
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof AuthorizationList>>
    readonly getResource: (
      id: IRI,
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof Resource>>
    readonly getSocialAgents: (
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof SocialAgentList>>
    readonly getRoles: (lang: string, context: IRI) => Effect.Effect<S.Schema.Type<typeof RoleList>>
    readonly createRole: (
      label: string,
      members: ReadonlyArray<S.Schema.Type<typeof IRI>>,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof RoleCreatedMessage>>
    readonly updateRole: (
      id: IRI,
      label: string,
      members: ReadonlyArray<S.Schema.Type<typeof IRI>>,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof RoleMembershipChangedMessage>>
    readonly deleteRole: (
      id: IRI,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof RoleDeletedMessage>>
    readonly getSocialAgentInvitations: (
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof SocialAgentInvitationList>>
    readonly getDataRegistries: (
      agentId: IRI,
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof DataRegistryList>>
    readonly listDataInstances: (
      agentId: IRI,
      registrationId: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof DataInstanceList>>
    readonly requestAccessUsingApplicationNeeds: (
      applicationId: string,
      agentId: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof NeedBasedAccessRequestSentMessage>>
    readonly requestAccessUsingAccessNeeds: (
      dataOwner: string,
      hasAccessNeedGroup: unknown,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof NeedBasedAccessRequestSentMessage>>
    readonly archiveAccessRequest: (
      request: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof AccessRequestArchivedMessage>>
    readonly createInvitation: (
      label: string,
      note: string | undefined,
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof InvitationCreatedMessage>>
    readonly acceptInvitation: (
      capabilityUrl: string,
      label: string,
      note: string | undefined,
      lang: string,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof InvitationAcceptedMessage>>
    readonly shareResource: (
      authorization: S.Schema.Type<typeof ShareAuthorization>,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof ShareAuthorizationConfirmation>>
    readonly authorizeApp: (
      authorization: S.Schema.Type<typeof Authorization>,
      accessRequestIri: IRI | undefined,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof AuthorizationGrantedMessage>>
    readonly revokeAuthorizations: (
      authorizations: ReadonlyArray<S.Schema.Type<typeof IRI>>,
      context: IRI
    ) => Effect.Effect<
      S.Schema.Type<typeof AuthorizationRevokedMessage>,
      AuthorizationRevocationFailure
    >
    readonly addAdmin: (
      webId: IRI,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof AdminAuthorizationGrantedMessage>>
    readonly removeAdmin: (
      webId: IRI,
      context: IRI
    ) => Effect.Effect<S.Schema.Type<typeof AdminAuthorizationRevokedMessage>>
  }
>() {}

export const rpcGroup = RpcGroup.make(
  Rpc.fromTaggedRequest(GetWebId),
  Rpc.fromTaggedRequest(CheckHandle),
  Rpc.fromTaggedRequest(BootstrapAccount),
  Rpc.fromTaggedRequest(RegisterPushSubscription),
  Rpc.fromTaggedRequest(ListApplications),
  Rpc.fromTaggedRequest(GetUnregisteredApplication),
  Rpc.fromTaggedRequest(GetAuthoriaztionData),
  Rpc.fromTaggedRequest(ListAuthorizations),
  Rpc.fromTaggedRequest(GetResource),
  Rpc.fromTaggedRequest(ListSocialAgents),
  Rpc.fromTaggedRequest(ListSocialAgentInvitations),
  Rpc.fromTaggedRequest(ListRoles),
  Rpc.fromTaggedRequest(CreateRole),
  Rpc.fromTaggedRequest(UpdateRole),
  Rpc.fromTaggedRequest(DeleteRole),
  Rpc.fromTaggedRequest(ListDataRegistries),
  Rpc.fromTaggedRequest(ListDataInstances),
  Rpc.fromTaggedRequest(RequestAccessUsingApplicationNeeds),
  Rpc.fromTaggedRequest(RequestAccessUsingAccessNeeds),
  Rpc.fromTaggedRequest(ArchiveAccessRequest),
  Rpc.fromTaggedRequest(CreateInvitation),
  Rpc.fromTaggedRequest(AcceptInvitation),
  Rpc.fromTaggedRequest(ShareResource),
  Rpc.fromTaggedRequest(AuthorizeApp),
  Rpc.fromTaggedRequest(RevokeAuthorizations),
  Rpc.fromTaggedRequest(AddAdmin),
  Rpc.fromTaggedRequest(RemoveAdmin)
)

export const rpcHandlers = rpcGroup.toLayer(
  Effect.gen(function* () {
    const saiService = yield* SaiService
    return {
      GetWebId: () => saiService.getWebId(),
      CheckHandle: ({ handle }) => saiService.checkHandle(handle),
      BootstrapAccount: ({ handle }) => saiService.bootstrapAccount(handle),
      RegisterPushSubscription: ({ subscription }) =>
        saiService.registerPushSubscription(subscription),
      ListApplications: ({ context }) => saiService.getApplications(context),
      GetUnregisteredApplication: ({ id }) => saiService.getUnregisteredApplication(id),
      GetAuthoriaztionData: ({ agentId, lang, accessNeedGroupIri, accessRequestIri, context }) =>
        saiService.getAuthorizationData(
          agentId,
          lang,
          accessNeedGroupIri,
          accessRequestIri,
          context
        ),
      ListAuthorizations: ({ grantee, lang, context }) =>
        saiService.getAuthorizations(grantee, lang, context),
      GetResource: ({ id, lang, context }) => saiService.getResource(id, lang, context),
      ListSocialAgents: ({ lang, context }) => saiService.getSocialAgents(lang, context),
      ListSocialAgentInvitations: ({ lang, context }) =>
        saiService.getSocialAgentInvitations(lang, context),
      ListRoles: ({ lang, context }) => saiService.getRoles(lang, context),
      CreateRole: ({ label, members, context }) => saiService.createRole(label, members, context),
      UpdateRole: ({ id, label, members, context }) =>
        saiService.updateRole(id, label, members, context),
      DeleteRole: ({ id, context }) => saiService.deleteRole(id, context),
      ListDataRegistries: ({ agentId, lang, context }) =>
        saiService.getDataRegistries(agentId, lang, context),
      ListDataInstances: ({ agentId, registrationId, context }) =>
        saiService.listDataInstances(agentId, registrationId, context),
      RequestAccessUsingApplicationNeeds: ({ applicationId, agentId, context }) =>
        saiService.requestAccessUsingApplicationNeeds(applicationId, agentId, context),
      RequestAccessUsingAccessNeeds: ({ dataOwner, hasAccessNeedGroup, context }) =>
        saiService.requestAccessUsingAccessNeeds(dataOwner, hasAccessNeedGroup, context),
      ArchiveAccessRequest: ({ request, context }) =>
        saiService.archiveAccessRequest(request, context),
      CreateInvitation: ({ label, note, lang, context }) =>
        saiService.createInvitation(label, note, lang, context),
      AcceptInvitation: ({ capabilityUrl, label, note, lang, context }) =>
        saiService.acceptInvitation(capabilityUrl, label, note, lang, context),
      ShareResource: ({ authorization, context }) =>
        saiService.shareResource(authorization, context),
      AuthorizeApp: ({ authorization, accessRequestIri, context }) =>
        saiService.authorizeApp(authorization, accessRequestIri, context),
      RevokeAuthorizations: ({ authorizations, context }) =>
        saiService.revokeAuthorizations(authorizations, context),
      AddAdmin: ({ webId, context }) => saiService.addAdmin(webId, context),
      RemoveAdmin: ({ webId, context }) => saiService.removeAdmin(webId, context),
    }
  })
)

export type UiRpcRouter = typeof rpcGroup
