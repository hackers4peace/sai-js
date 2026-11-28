---
type: frontend
title: Authorization UI
description: The Vue 3 + Vuetify + Pinia authorization console — entrypoint, router and pages, Pinia stores, the @effect/rpc client, the NDJSON events stream, localization, and PWA push.
tags: [ui, vue, vuetify, pinia, effect, pwa]
sources:
  - id: openwiki-source-bd75eaf04aa4e6c706ab491f
    resource: repo://ui/authorization/e2e/support.ts
  - id: openwiki-source-791f6c3ba8bda98bd2981258
    resource: repo://ui/authorization/src/components/AuthorizeApp.vue
  - id: openwiki-source-a3fc2fbd28c4b3f035ac208f
    resource: repo://ui/authorization/src/effect.ts
  - id: openwiki-source-59c73756667a9a84494055ec
    resource: repo://ui/authorization/src/events.ts
  - id: openwiki-source-17a10a75566f17fa07d6bad6
    resource: repo://ui/authorization/src/main.ts
  - id: openwiki-source-3f9ce578a40e86af10ea5764
    resource: repo://ui/authorization/src/router/index.ts
  - id: openwiki-source-1de1cb7b4e5904caddca9b5c
    resource: repo://ui/authorization/src/store/app.ts
  - id: openwiki-source-d35913359d5c36fd4a96bea1
    resource: repo://ui/authorization/src/tracing.ts
  - id: openwiki-source-115b92ff88e5a5db36bb3b82
    resource: repo://ui/authorization/src/views/ApplicationList.vue
  - id: openwiki-source-eb958bdbb71f90b66e02abb5
    resource: repo://ui/authorization/src/views/Authorizations.vue
  - id: openwiki-source-40f13cc3d1f38241edefd8a7
    resource: repo://ui/authorization/src/views/SocialAgentList.vue
  - id: openwiki-source-1f2b0c598f24062f7708088d
    resource: repo://ui/authorization/vite.config.ts
generated: { by: "pi", at: "2026-11-28T20:26:32.997Z" }
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T20:26:32.997Z
---

# Authorization UI

`ui/authorization` is the single-page Vue 3 authorization console (`sai-authz-ui`),
served by Vite and reverse-proxied at `ui.auth.docker`.

## Bootstrap and routing

`src/main.ts` loads the runtime config (fetched `config.json`) **before**
mounting: on success it creates the app and `registerPlugins()` (Vuetify MD3,
fluent-vue, router, Pinia); on failure it renders a static error page. The
router (`src/router/index.ts`) has `/` (a default layout with `applications`,
`social-agents`, `roles`, `role`, `data-registries`, `authorizations`,
`settings`, `invitation` children), `/authorize` (the OIDC interaction
resolver), and `/login`. A global guard calls `getWebId()` and redirects to
`login` on failure.

## Pinia stores

- `core` (`store/core.ts`) — `userId`, language (persisted to `localStorage`
  with dynamic `.ftl` import), push subscription, and the cookie-based account
  lifecycle (`signIn/signUp/signOut`) against the `.account` endpoints.
- `app` (`store/app.ts`) — the registry cache (`socialAgentList`, `roleList`,
  `applicationList`, `invitationList`, `dataRegistryList`), plus the per-grantee
  `authorizationList` loaded by `listAuthorizations(grantee)`, `currentContext()`
  (org context or own webId), `switchContext` with revert-on-error, and the
  activity snackbar/claim tracker. Most actions pass `currentContext()` as the
  RPC `context` argument.

### Contexts in the UI

- The context switcher is populated only while the current context equals the
  signed-in user (`listSocialAgents` builds `contexts` inside that guard), so an
  org context is entered from the personal one and a rejected switch reverts.
- The request-access, "access requested" and archive affordances in
  `DataRegistryList.vue` are rendered from `agent.accessRequestsSent`. The
  service fills that list only for the personal context, so an org admin sees
  neither the button nor any outgoing request; the RPC would still accept the
  org context.
- Activity rows are filtered by `currentContext()`: a done row whose `actor` is
  not the current context is ignored (`events.ts`), and org activities arrive on
  the admin's personal stream with the org as actor.

Journey-by-journey coverage is in
[Supported user journeys and per-context availability](../architecture/user-journeys.md).

## RPC client and events stream

`src/effect.ts` builds the client with `RpcClient.make(rpcGroup)` from
`@janeirodigital/sai-api-messages` and serves it over
`RpcClient.layerProtocolHttp({ url: ${backendBaseUrl}/.sai/api })` with
`RpcSerialization.layerNdjson`; the `FetchHttpClient` layer sets
`credentials: 'include'` for cookie auth. The URL is read when the layer is
built (the first RPC), not at import: the router imports this module before
`main.ts` has loaded `config.json`, and reading it eagerly threw "Runtime config
not loaded" and left a blank page. An `AuthFetch` layer also applies
`HttpClient.filterStatusOk`, because an unauthenticated request answers with a
non-NDJSON 4xx body that the NDJSON transport cannot read; without it the call
would never settle and the router guard could not send the browser to `/login`.
`UiTracingLive` (a `WebSdk` layer exporting browser spans to OTLP) makes the
per-request HTTP client span real, so @effect/platform's tracer propagation
emits the `traceparent` the server reads.
Every exported function
(`getWebId`, `authorizeApp`, `listAuthorizations`, `revokeAuthorizations`,
`shareResource`, …) builds a typed `@effect/rpc`
request and `Effect.runPromise`s it. Activity-first RPCs echo the triggering
activity IRI as `activityId`; the app store records it as the claim anchor and
the stream handler matches the incoming row by exact id (no cross-binding).

`src/events.ts` opens `GET /.sai/events` (NDJSON, cookie-authed), runs
`fullRefresh()` on first connect and every reconnect, and `handleActivity`
refreshes the relevant store per activity class (filtering by
`actor === currentContext()`), with exponential-backoff reconnect and a
heartbeat watchdog.

The connection is a small state machine (`stopped → connecting → open ⇄
reconnecting`): on open it fires a **full store refresh** (snapshot resync —
the server never replays), the server heartbeats every ~30s and a watchdog
aborts a silent connection, and reconnects back off exponentially (1s → 30s).
Store freshness is soft, with three refresh kinds: **synchronous** (right after
the RPC returns — what the service already mutated), **completion-driven**
(a `done` event → targeted refetch by activity type), and **baseline** (view
mount + the `fullRefresh` on every (re)connect).

Access-request indicators are per-request collections: the `SocialAgent`
projection carries `accessRequestsSent` and `accessRequestsReceived`, and the
social-agent/data-registry views show their counts as badges and open the
matching authorization screen. An owner can archive a still-open request from
the list (`archiveAccessRequest`); `AccessRequestGranted` and
`AccessRequestArchived` are terminal resolutions, so the events stream clears
the indicator without a follow-up workflow.

## Authorization view and revoke flow

The **“Manage access”** icon on `SocialAgentList` and `ApplicationList` rows
routes to the `authorizations` view with `grantee`, `label`, and `kind` query
parameters. `Authorizations.vue` loads `listAuthorizations(grantee)` into
`appStore.authorizationList` and renders one card per data owner, with the
inheritance tree built globally from `inheritsFromAuthorization` (children stay
under their parent even when the child omits `dataOwner`), depth indentation,
the resolved shape-tree label, scope/registration subtitle, access-mode chips,
and a `via role` note when the row's grantee is a role rather than the selected
agent.

Selection and revocation are authorization-level only — the UI never sees or
sends grant IRIs:

- A parent checkbox toggles all its descendants; a partially selected parent is
  indeterminate. **Select all** toggles the whole list, and the Revoke button is
  disabled while nothing is selected.
- Revoke opens a confirmation dialog. On confirm, `appStore.revokeAuthorizations`
  calls the `RevokeAuthorizations` RPC, claims the returned `activityId` as an
  `AuthorizationRevoked` activity (the uniform claim anchor), and refreshes the
  peer/app lists. It deliberately does **not** re-read the authorization list
  eagerly: the workflow deletes the rows asynchronously, so an eager read would
  still show them and could race a per-row read against the deletion. The
  `AuthorizationRevoked` done-row re-reads the list instead; when the RPC
  returns no `activityId` (all selected rows were already gone) the store
  re-reads the list directly because no workflow will run.
- A typed `AuthorizationRevocationFailure` is shown as its machine-readable code
  (`revocation-failed-code`) instead of a generic defect.
- The `AuthorizationRevoked` done-row in `events.ts` refreshes both the
  social-agent and application lists again (cheap and idempotent), so badges and
  generated-authorization state catch up even if the eager refresh raced the
  workflow.

The view is read-only apart from revoke: it shows the recorded authorizations
(the source of truth) and the deletion is projected onto grants by the Temporal
workflow — see
[Authorization revocation and grant projections](../architecture/authorization-revocation.md).

Approving a pending access request does not default to the owner's whole data
set. `AuthorizeApp.vue`'s `applyRequestedSelections` reads the
`dataInstances`/`dataRegistration` fields of the approval view's access-need
group, forces the top-level scope to `agent`, and then preselects either the
named registration as a whole (registration-scoped need) or exactly the
requested instances inside the registration whose shape tree matches. The load
of that registration's instances is best-effort: a registration the approver
cannot read is left unselected rather than failing the screen. The owner can
still widen or narrow the selection before authorizing.

## Localization and PWA

fluent-vue bundles (`.ftl` files under `src/locales/`) drive `$t`/`$ta`
localization, checked by `unplugin-fluent-vue`. The PWA is configured in
`vite.config.ts` via `VitePWA` (`injectManifest`, `autoUpdate`, `share_target`
on `/invitation`), and `src/sw.js` handles web push and broadcasts to clients.

## Browser e2e

`ui/authorization/e2e` drives the console in Chromium against the dev stack.
`playwright.config.ts` runs one worker serially at `https://ui.auth.docker`,
with 20 s expect timeouts for cold pods and traces, screenshots and video on for
every test. The specs cover login during an auth redirect, invitation
acceptance, the need-based access request flow, the authorization list, and the
vuejectron share flow; `e2e/support.ts` and `e2e/fixtures.ts` hold the browser
and seeding helpers. The specs are individual-context only — each signs a seeded
individual account in and never switches context — so org behaviour is covered
by the vitest and component suites. The suite runs under Dagger through `dagger call
playwright` (red runs fail) or `dagger call playwright-report` (always exports
the HTML report and traces). See
[Integration test suite](../testing/integration-tests.md#browser-e2e).

## Related pages

- [Supported user journeys and per-context availability](../architecture/user-journeys.md)
- [Org-context data plane](../services/org-context.md)
- [Integration test suite](../testing/integration-tests.md)
