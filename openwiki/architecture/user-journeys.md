---
type: architecture
title: Supported user journeys and per-context availability
description: Every journey the codebase supports today, whether it is reachable as an individual or as an organization admin, and the integration test, Playwright spec, and LikeC4 view that evidence it per context.
tags: [journeys, contexts, org-admin, testing, likec4, coverage]
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T20:26:32.997Z
sources:
  - id: openwiki-source-c18acf0c50387f2e5ea026d1
    resource: repo://packages/components/src/ActivityWebhookHandler.ts
  - id: openwiki-source-90c157df451973113a63b968
    resource: repo://packages/components/src/AdminImpersonationAuthority.ts
  - id: openwiki-source-92862eeddb750415b0a0a89f
    resource: repo://packages/components/src/ApiHandler.ts
  - id: openwiki-source-e8d4b9864d3ab4faffa47974
    resource: repo://packages/components/src/services/Admin.ts
  - id: openwiki-source-452244fad48fe4fdb39195dd
    resource: repo://packages/components/src/services/Context.ts
  - id: openwiki-source-76e0a2c12a92f1fa98f17d68
    resource: repo://packages/components/src/services/InvitationRegistry.ts
  - id: openwiki-source-d5d71ad8cddece4a004d0065
    resource: repo://packages/components/src/services/queries/org.ts
  - id: openwiki-source-20e9ce588a1e0e4469c2c993
    resource: repo://packages/components/src/services/RoleRegistry.ts
  - id: openwiki-source-ec9b01d4f49d308517fdc575
    resource: repo://packages/components/src/services/ShareResource.ts
  - id: openwiki-source-7cd34df70d8c46bce104c371
    resource: repo://packages/components/src/services/SocialAgentRegistry.ts
  - id: openwiki-source-431ff780c51bd57ac5545ec1
    resource: repo://packages/components/src/StorageExchangeAccessPolicy.ts
  - id: openwiki-source-0d7251d8ee3022c78e8a71bc
    resource: repo://test/org-context.test.ts
  - id: openwiki-source-bd75eaf04aa4e6c706ab491f
    resource: repo://ui/authorization/e2e/support.ts
  - id: openwiki-source-1de1cb7b4e5904caddca9b5c
    resource: repo://ui/authorization/src/store/app.ts
  - id: openwiki-source-172b310dc5b668a3d7d2c391
    resource: repo://ui/authorization/src/views/DataRegistryList.vue
generated: { by: "pi", at: "2026-11-28T20:26:32.997Z" }
---

# Supported user journeys and per-context availability

The same RPC surface serves every journey: each service call carries a `context` IRI and the
handler resolves it with `resolveContext` before doing anything else
([`ApiHandler.ts`](../../packages/components/src/ApiHandler.ts),
[`services/Context.ts`](../../packages/components/src/services/Context.ts)). Availability is
therefore not a feature matrix over endpoints — it is a matrix over **who the context makes
you**.

- **Individual** — the signed-in user's own registry set. `resolveContext` returns it
  unconditionally: the session, the user's registry set and the user's pod endpoints.
- **Org admin** — an organization's registry set. It is reachable only when the user's
  registration of that org carries a reciprocal `interop:hasAdminGrant`
  (`isAdminOf`); otherwise every RPC fails with `not an admin of <org>`. Reads go through the
  query-only `/.sai/sparql-admin` endpoint, the org's own pods are read with a read-only
  `scope: admin` exchange, and peer storages are read through read-only impersonation narrowed
  to `odrl:read`. Writes are recorded with `actor`, `grantedBy` and `dataOwner` set to the
  **org** WebID, and the Temporal workflows rebuild the org's own session to materialise them.
  See [Org-context data plane](../services/org-context.md) and
  [Organization admin model](org-admin.md) for the mechanism, and
  [RPC contract and service layer](../services/rpc-and-services.md) for where the context is
  resolved.

Two consequences follow, and they explain most of the table below. First, an org context is
**admin-only**: there is no member or reader context, so a non-admin sees nothing of the org.
Second, acting in an org context means acting **as the org**: authorizations, roles,
invitations and admin grants created there belong to the org, not to the person. A journey can
therefore be "the same RPC" and still differ in who owns the result and whether the UI can
reach it.

## Journey matrix

Legend: **tested** — an integration or component test covers the journey in that context ·
**partial** — the context path exists in code, only the other context is tested ·
**n/a** — no path at all. Statuses are about evidence, not intent.

| Journey | Individual | Org admin | Evidence | Diagram |
| --- | --- | --- | --- | --- |
| Create an account | tested | n/a | `test/account-creation.test.ts`, `AccountService.startBootstrapAccount` | `index`, `account` in `docs/architecture.c4` |
| Enter the authorization screen | tested | partial | `test/authorization.test.ts`, `e2e/vuejectron-share.spec.ts` | `authorization`, `authorization-data-app` |
| Discover agents and registrations | tested | tested | `test/agent-discovery.test.ts`, `test/discovery.test.ts`, `test/org-context.test.ts` | `application-registration-discovery`, `social-agent-registration-discovery`, `org-registry-set-discovery` |
| Authorize an application | tested | partial | `test/authorization.test.ts`, `e2e/vuejectron-share.spec.ts`; org path only for a social agent | `authorization-data-app`, `authorization` |
| Share a resource | tested | tested | `test/share.test.ts`, `test/org-context.test.ts` | `share-resource` |
| Request access | tested | n/a in UI | `test/access-request.test.ts`, `test/specific-instance-access-request.test.ts`, `e2e/access-request.spec.ts` | `request-access`, `authz-data-need-based-request` |
| Approve or deny a request | tested | partial | `test/authorization.test.ts`, `e2e/access-request.spec.ts` | `approve-access-request`, `deny-access-request` |
| Consume grants at a resource server | tested | tested (read-only) | `test/access-grants.test.ts`, `test/lws-auth.test.ts`, `test/org-context.test.ts`, `test/impersonation.test.ts` | `lws-authorization`, `lws-authorization-id-jag`, `sai-id-jag`, `lws-impersonation`, `org-context-peer-read` |
| Inspect and revoke authorizations | tested | partial | `test/authorizations.test.ts`, `test/authorization-revocation.test.ts`, `e2e/authorizations.spec.ts` | `authorization-revocation` |
| Manage roles | tested | partial | `test/roles.test.ts`; org create/read in `test/org-context.test.ts`, `packages/components/test/role-registry.test.ts` | `role-membership-change`, `role-deletion` |
| Invite and accept a peer | tested | tested | `test/invitation.test.ts` (personal, admin send, admin receive), `e2e/invitation.spec.ts` | `invitation`, `admin-invitation-send`, `admin-invitation-receive` |
| Propagate grants to peers | tested | tested | `test/federation-mirror.test.ts`, `test/reciprocal-webhook.test.ts`, `test/reconciliation.test.ts` | `reciprocal-registration-update` |
| Manage admins | tested | tested | `test/personal-admin.test.ts`, `test/org-context.test.ts`, `test/admin-events.test.ts` | `org-admin-add`, `org-admin-remove`, `org-admin-add-personal`, `org-admin-remove-personal` |
| Work in an org context | tested | tested | `test/org-context.test.ts`, `test/admin-events.test.ts` | `org-registry-set-discovery` |
| Notifications and live updates | tested | tested (stream), untested (push) | `test/reciprocal-webhook.test.ts`, `test/admin-events.test.ts` | `reciprocal-registration-update` |
| Localize the UI | untested | untested | `packages/api-messages/README.md` contract, `ui/authorization/src/locales` | — |

The test inventory by file (Dagger pipeline, seed reset, race barriers) lives in
[Integration test suite](../testing/integration-tests.md); the per-view flow detail lives in
[Sequence and discovery flows](../temporal/sequence-views.md). This page only connects the two
to the contexts.

## What actually differs

Five asymmetries are worth knowing, because each one is a place where "the same RPC" is not
the same journey.

**Outgoing access requests are individual-only in the UI.** Both request RPCs write into the
selected context, so an org-context call records the request in the org's activity registry
with the org as actor. But `getSocialAgents` computes `accessRequestsSent` only when
`ctx.webId === ctx.userWebId`
([`SocialAgentRegistry.ts`](../../packages/components/src/services/SocialAgentRegistry.ts)), and
the request, "access requested" and archive affordances are all rendered from that list
([`DataRegistryList.vue`](../../ui/authorization/src/views/DataRegistryList.vue)). An org admin
therefore never sees the button, the pending state or the archive action. The deferred design
is recorded in [Deferred and open designs](deferred-designs.md).

**The last-admin guard only exists for an org.** `removeAdmin` refuses to remove the final
admin when the context is not the caller's own (`ctx.webId !== ctx.userWebId`); in the personal
context the owner remains the operator, so demoting the only admin is allowed
([`services/Admin.ts`](../../packages/components/src/services/Admin.ts)). The org ACR rewrite
keeps the remaining admin; the personal rewrite clears `fullAdminAccess` when the list empties.

**Push subscriptions are keyed to the person, not the context.** `registerPushSubscription`
takes no context parameter and stores the subscription under `session.webId`
([`ApiHandler.ts`](../../packages/components/src/ApiHandler.ts)). Org events still arrive,
because the webhook handler forwards them onto the admin's stream keyed by the admin's WebID
([`ActivityWebhookHandler.ts`](../../packages/components/src/ActivityWebhookHandler.ts)), but
nothing scopes a push delivery to an organization.

**The org read plane is not the personal one.** Registry queries switch transport by context:
the personal context uses the session's internal endpoint, the org context uses the query-only
`/.sai/sparql-admin` endpoint
([`services/queries/org.ts`](../../packages/components/src/services/queries/org.ts)). Peer
documents are read with the context's storage fetch, which for an org means read-only
impersonation for peer storages and a read-only admin exchange for the org's own pods
([`AdminImpersonationAuthority.ts`](../../packages/components/src/AdminImpersonationAuthority.ts),
[`StorageExchangeAccessPolicy.ts`](../../packages/components/src/StorageExchangeAccessPolicy.ts)).
The org's own storage exchange is refused on purpose, because it would mint owner scope.

**No E2E spec enters an org context.** Every Playwright spec signs a seeded individual
account in through `signIn` and drives the personal context; the context switcher is populated
only while the current context equals the signed-in user
([`store/app.ts`](../../ui/authorization/src/store/app.ts),
[`e2e/support.ts`](../../ui/authorization/e2e/support.ts)). Org behaviour is therefore proven
by integration and component tests, never through the browser.

## Reading the statuses

`tested` for the individual context means one of the integration files under `test/` or the
component files under `packages/components/test/` exercises the journey against the deployed
stack. `tested` for the org context means `test/org-context.test.ts` (plus the admin and
invitation suites) covers it; that suite pins discovery, registry-set resolution, context
authorization, owner identity, admin gating and the last-admin guard, peer granted data, the
org's own data plane, sharing an org instance, and authorizing a social agent over the org's
data.

`partial` marks the cases where the code path is context-aware — the services take
`ResolvedContext` and write as `ctx.webId` — but only the individual (or only the
social-agent) variant is covered: application authorization, incoming request approval,
authorization listing and revocation, role update/delete, and role sharing in an org context.
`n/a` marks the two genuine gaps: an org context cannot be created, and an org admin cannot
request or archive access from the UI. Both are tracked in
[Deferred and open designs](deferred-designs.md); the untested set is repeated there as an
open item so it is not mistaken for a supported guarantee.

## Related pages

- [Organization admin model](org-admin.md) — the marker, the AdminGrant and the ACR rewrite
  behind the org context.
- [Org-context data plane](../services/org-context.md) — the `/sparql-admin` endpoint,
  impersonation and the ACP limitation.
- [RPC contract and service layer](../services/rpc-and-services.md) — where `resolveContext`
  sits and how transports are selected.
- [Sequence and discovery flows](../temporal/sequence-views.md) — the LikeC4 views named in
  the matrix.
- [Integration test suite](../testing/integration-tests.md) — how the suites run and what each
  file covers.
- [Authorization UI](../ui/authorization-ui.md) — the views that call these journeys.
- [Deferred and open designs](deferred-designs.md) — organization creation, org-scoped access
  requests, and the unverified list.
