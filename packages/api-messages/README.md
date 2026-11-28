# SAI API Messages

[![CI](https://github.com/janeirodigital/sai-impl-service/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-impl-service/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-impl-service)](https://github.com/janeirodigital/sai-impl-service/blob/main/LICENSE)

Interfaces used between the API handler of [SAI Authorization Agent Service](https://github.com/janeirodigital/sai-impl-service/tree/main/packages/service)
and a front end (e.g. [SAI Authorization Agent Web](https://github.com/janeirodigital/sai-impl-web))

## Features

### Applications

- Get all [Application Registrations](https://solid.github.io/data-interoperability-panel/specification/#application-registration) from the [Agent Registry](https://solid.github.io/data-interoperability-panel/specification/#ar-registry)
- Get all the data needed to authorize an application
  - [Access Need Group](https://solid.github.io/data-interoperability-panel/specification/#access-need-group) of the application, including [Access Descriptions](https://solid.github.io/data-interoperability-panel/specification/#access-descriptions) in a preferred language
  - [Shape Tree](https://shapetrees.org/TR/specification/), including [Shape Tree Description](https://shapetrees.org/TR/specification/#descriptions) in a preferred language.
- Authorize an application. Based on provided user input
  - crates an [Application Registration](https://solid.github.io/data-interoperability-panel/specification/#application-registration)
  - creates an [Access Authorization](https://solid.github.io/data-interoperability-panel/specification/#access-authorization)
  - generates [Access Grant](https://solid.github.io/data-interoperability-panel/specification/#access-grant) and adds it to the Application Registration.

### Social Agents

- Get all [Social Agent Registrations](https://solid.github.io/data-interoperability-panel/specification/#social-agent-registration) from the [Agent Registry](https://solid.github.io/data-interoperability-panel/specification/#ar-registry)
- Create new [Social Agent Registration](https://solid.github.io/data-interoperability-panel/specification/#social-agent-registration) in the [Agent Registry](https://solid.github.io/data-interoperability-panel/specification/#ar-registry). Including minimal annotations from the user.

### Data Registries

- Get all [Data Registries](https://solid.github.io/data-interoperability-panel/specification/#data-registry) with all their [Data Registrations](https://solid.github.io/data-interoperability-panel/specification/#data-registration). It does not include any [Data Instances](https://solid.github.io/data-interoperability-panel/specification/#data-instance) from those registrations.

## Message schemas

All payloads and responses are Effect schemas in `src/effect.ts`. `IRI` is a branded string, so an API boundary can tell an identifier from a plain string. `Scopes` is a readonly const object with a derived union instead of an enum, because Node 26 runs TypeScript in strip-only mode and does not support enums.

`AccessModes` maps the four UI action names `Read`, `Modify`, `Create`, and `Delete` to the SAI access action IRIs. UI keys stay action names; `Update` was renamed to `Modify` with the action-IRI migration. `WebPushSubscription` carries `endpoint`, `p256dh`, and `auth`.

`Application` and `UnregisteredApplication` carry `id`, `name`, optional `logo`, optional `callbackEndpoint` (`interop:hasAuthorizationCallbackEndpoint`), and `accessNeedGroup` (`interop:hasAccessNeedGroup`). The commented-out registration and update dates are not part of the current contract.

## Access needs and roles

`AccessNeed` carries `label`, optional `description`, optional `required`, `access` as an IRI array, `shapeTree` (`id`, `label`), optional `parent`, and recursive `children`. `dataInstances` appears in request approvals only, and `dataRegistration` appears in registration-scoped requests only. `AccessNeedGroup` adds `needs`, `descriptionLanguages`, and `lang`.

`RoleWithAccess` is one UI row with `role`, `label`, and expanded `members`. A role grant is materialized as one grant per member, so `members` is the expanded bearer set. `label` is language-picked and falls back to the role IRI.

`Resource.accessGrantedTo` lists agents granted access directly. `accessGrantedViaRoles` lists roles with their members expanded. The two stay separate because one agent can be granted directly and also be a member of a granted role.

## Social agents

`SocialAgent.accessRequestsReceived` lists open incoming need-based access requests as AccessRequest IRIs. Each entry is an approval entry that opens the authorization screen with `accessRequestIri`. The list is empty when nothing is pending, because a grant or a denial drops the entry. `accessRequestsSent` lists open outgoing requests as snapshot IDs (urn:uuid), which are the archive targets. It is empty when nothing is pending, because a grant or an archive drops the entry.

`SocialAgent.admin` is the direct admin marker on the current context's registration of the agent, and it drives the toggle-admin button. `adminOf` is the reciprocal marker: the signed-in user is an admin of the agent's registry set. It only matters in the personal context and feeds the context switcher.

## Acknowledgements

Most write RPCs follow the activity-first pattern. The RPC writes the activity and returns a pending acknowledgement; the workflow materializes the resource afterwards. The acknowledgement echoes a pending handle and the triggering `activityId`, the uniform UI claim anchor that `bindClaim` matches to the stream event by id. The `Message` suffix separates an acknowledgement from the activity class with the same name.

- `InvitationAcceptedMessage`: `accepted` and `activityId`. The acceptance completes asynchronously through the acceptor's `invitationAccepted` workflow.
- `InvitationCreatedMessage`: `accepted`, the pre-minted invitation `id`, `activityId`, `label`, and optional `note`. The `createInvitation` workflow PUTs the invitation at `id` and generates `capabilityUrl` there, so the acknowledgement carries no `capabilityUrl` and no full resource. The UI learns the capability URL after completion.
- `NeedBasedAccessRequestSentMessage`: `accepted` and `activityId`. The requester mints no real request id; the data owner mints it on its side.
- `AccessRequestArchivedMessage`: `archived` and optional `activityId`. `archived: false` means the request was not open (unknown snapshot or already resolved), so the archive was a no-op. Archiving is terminal: no workflow and no `ActivityCompleted`.
- `RoleMembershipChangedMessage`: the role-to-be `id`, `label`, `members`, and `activityId`. The `updateRole` workflow PATCHes the role to that state and regenerates grants.
- `RoleCreatedMessage`: the role-to-be `id`, `label`, `members`, and `activityId`. The RPC mints the id, and the `createRole` workflow PUTs the role there.
- `RoleDeletedMessage`: the deleted role `id` and `activityId`. The `deleteRole` workflow deletes the role and regenerates grants.
- `AdminAuthorizationGrantedMessage`: the pre-minted `id` and `activityId`. The `addAdmin` workflow PUTs the resource, grants access, and rewrites the ACR.
- `AdminAuthorizationRevokedMessage`: the revoked `id` and `activityId`. The `removeAdmin` workflow deletes the resource, revokes grants, rewrites the ACR, and rechecks the last-admin guard.
- `AuthorizationGrantedMessage`: the pre-minted DataAuthorization `ids` and `activityId`. The `processAuthorizationGranted` workflow materializes the authorizations at those ids.
- `AuthorizationRevokedMessage`: optional `activityId` and the expanded `authorizations` closure. `activityId` is absent when every selected authorization was already removed and the RPC was a no-op.

## Activity projections

These schemas mirror the data-model `ActivityData` union, which is the wire truth. They use the same field sets, but every IRI is a plain `S.String` because no reference objects travel on the wire. The data-model `XId` types stay in temporal inputs.

The `as:object` forms follow the same rules. A live link is a plain string, a set is a string array, and a snapshot embeds its POJO projection. `NeedBasedAccessRequestSent`, `InvitationAccepted`, `InvitationCreated`, `AgentRegistrationAdded`, `AdminAuthorizationGranted`, `AdminAuthorizationRevoked`, `AuthorizationDenied`, `AuthorizationRevoked`, `RoleMembershipChanged`, `RoleCreated`, and `RoleDeleted` drop `target`; the changed record's id rides `object.id`. `NeedBasedAccessRequestReceived` targets the AccessRequest registry, `AuthorizationGranted` targets the Authorization registry, `DelegatedGrantsUpdated` targets the peer, and `ActivityCompleted` targets the completed activity.

The embedded snapshots are `EmbeddedSocialAgentInvitation`, `EmbeddedSocialAgentRegistration`, `EmbeddedNeedBasedAccessRequest`, `EmbeddedAdminAuthorization`, `EmbeddedAuthorization` (the denied request structure), and `EmbeddedDataAuthorization` (the term-covered granted fields). `AuthorizationGranted` carries all grantees in one activity; a decline or no-grant is `AuthorizationDenied`. `AuthorizationRevoked` carries DataAuthorization refs for the selected and expanded descendants, and `grantee` is the routing key that survives deletion of the referenced resources.

## Authorizations

`RecordedDataAuthorization` is a data authorization as the authorization agent returns it. It carries the authorization fields plus `shapeTreeLabel`, resolved from the shape tree description in the requested language and falling back to the shape tree IRI. `AccessAuthorization` is the list, and `AuthorizationList` is the same shape returned by `ListAuthorizations`.

`ListAuthorizations` is read-only. Grants are projections, authorizations are the source of truth, and revocation targets this list.

`ShareAuthorization` carries `applicationId`, `resource`, `agents`, `accessMode`, and per-shape-tree `children` with their access modes. `ShareAuthorizationConfirmation` returns the `callbackEndpoint`.

`AuthorizationRevocationFailure` is a machine-readable refusal union: `unauthorized`, `empty-selection`, `not-a-data-authorization`, and `mixed-grantee`. These are validation errors, not 500 defects. `RevokeAuthorizations` sends selected DataAuthorization IRIs; the service expands the inheritance closure and writes one `AuthorizationRevoked` activity per grantee. The workflow deletes the authorizations and reconciles the grant projections. The UI never targets grants directly.

`RequestAccessUsingApplicationNeeds` keeps an `agentId` for dev-environment manual testing; the service extracts the access needs from the application's client-id document. `RequestAccessUsingAccessNeeds` is the tested path and takes the data owner and the embedded access need group.

## Known gaps

- `DataRegistration.dataOwner` is not in the schema yet, and `DataRegistration.label` should be ensured.
- `AuthorizationData.id` should be renamed to `agentId`.
- `lang` fields still need language-code validation.
- The registration and update date fields are commented out; `interop:registeredAt` needs a name that does not imply access.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
