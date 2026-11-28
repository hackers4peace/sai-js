---
type: architecture
title: Deferred and open designs
description: Design decisions that are recorded but not implemented — creation-metadata auditing, the n3 dependency decision, the components/Temporal extraction options, the open JSON-LD context split, creating an organization, requesting access on behalf of an organization, and the journeys still unverified in an org context.
tags: [design, backlog, auditing, n3, refactoring, json-ld, org, context]
sources:
  - id: openwiki-source-c0205b43a17c234bb2f8a74c
    resource: repo://docs/jsonld.md
  - id: openwiki-source-6028df227cf0c5e36d839191
    resource: repo://environments/data/registry.trig
  - id: openwiki-source-5b54a58d1b51cd490b0e7162
    resource: repo://package.json
  - id: openwiki-source-fc4b5fd3338ed5d4ced2af52
    resource: repo://packages/authorization-agent/src/agent-registry.ts
  - id: openwiki-source-9a0178ffa2620c135186d460
    resource: repo://packages/components/package.json
  - id: openwiki-source-c18acf0c50387f2e5ea026d1
    resource: repo://packages/components/src/ActivityWebhookHandler.ts
  - id: openwiki-source-f61ceb613541bbcadb627564
    resource: repo://packages/components/src/InvitationHandler.ts
  - id: openwiki-source-3e8f48f62968e08a27cd3572
    resource: repo://packages/components/src/services/Account.ts
  - id: openwiki-source-452244fad48fe4fdb39195dd
    resource: repo://packages/components/src/services/Context.ts
  - id: openwiki-source-c4233c9bce7ccb07d3edd54a
    resource: repo://packages/components/src/services/ReciprocalMirror.ts
  - id: openwiki-source-ec9b01d4f49d308517fdc575
    resource: repo://packages/components/src/services/ShareResource.ts
  - id: openwiki-source-7cd34df70d8c46bce104c371
    resource: repo://packages/components/src/services/SocialAgentRegistry.ts
  - id: openwiki-source-03c71d0f7eed5c1f113d08e3
    resource: repo://packages/components/src/temporal/workflows/grants.ts
  - id: openwiki-source-42b7781fbb51339433b3e01d
    resource: repo://packages/data-model/src/data-instance.ts
  - id: openwiki-source-4145984dba951ce74407f559
    resource: repo://packages/data-model/src/role.ts
  - id: openwiki-source-e9c9aa3b6c288bd1ddbc9842
    resource: repo://packages/data-model/src/web-id-profile.ts
  - id: openwiki-source-81028398d49b5413dde247f1
    resource: repo://packages/test-utils/src/fuseki.ts
  - id: openwiki-source-a9641e35b6a54ba0aca67443
    resource: repo://packages/utils/src/namespaces.ts
  - id: openwiki-source-863d51dc4bd9535a1e557732
    resource: repo://packages/utils/test/match.test.ts
  - id: openwiki-source-04f6a81cd8f58552c8dfc86f
    resource: repo://services/id/cid.ts
  - id: openwiki-source-0d7251d8ee3022c78e8a71bc
    resource: repo://test/org-context.test.ts
  - id: openwiki-source-1de1cb7b4e5904caddca9b5c
    resource: repo://ui/authorization/src/store/app.ts
  - id: openwiki-source-172b310dc5b668a3d7d2c391
    resource: repo://ui/authorization/src/views/DataRegistryList.vue
generated: { by: "pi", at: "2026-11-28T20:26:32.997Z" }
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T20:26:32.997Z
---

# Deferred and open designs

This page records design decisions that are **not implemented** so they do not
get mistaken for current behavior. Each section states what exists today, what
was decided or recommended, and where the work is tracked. The GitHub issue
numbers refer to `hackers4peace/sai-js`; they are not API contracts.

The former `docs/plans/` tree and `docs/plan.md` were deleted once their content
landed in code and pages. Three reference notes remain in the repository:
[`docs/jsonld.md`](../../docs/jsonld.md) holds the measured `jsonld@9` behaviour
and the open context items, while `docs/grants.md` and `docs/odrl.md` describe
the grant and ODRL vocabulary shapes. `docs/sai-access-profile.md` was folded
into [Access request wire profile and need resolution](access-request-profile.md)
and deleted.

## 1. Generic creation-metadata auditing

sai-js used to write `interop:registeredBy`, `interop:registeredWith`,
`interop:registeredAt`, and `interop:updatedAt` on every container create via
`setTimestampsAndAgents`. The write was removed: nothing in the repository read
the properties, and `updatedAt` was stale the moment anything changed. The terms
survive as vocabulary and test fixtures only
([`utils/src/namespaces.ts`](../../packages/utils/src/namespaces.ts),
[`utils/test/match.test.ts`](../../packages/utils/test/match.test.ts)).

The intended replacement is server-side or Solid-server-provided audit metadata
rather than application-written properties. Open questions: whether ACR
documents should also stop writing agent/client data, what consumes the metadata
once it exists, and whether the source is a server audit log or RDF metadata.
Tracked as issue #103.

## 2. The `n3` dependency

`n3` remains a direct dependency of the `utils`, `test-utils`, `data-model`,
`components`, and `authorization-agent` workspace packages, plus the
non-workspace `services/id` service
([`components/package.json`](../../packages/components/package.json),
[`utils/package.json`](../../packages/utils/package.json),
[`services/id/package.json`](../../services/id/package.json)). It is still used
for:

- RDF/JS `Store`/`DataFactory` in `utils`, `data-model`, `authorization-agent`,
  `SaiPermissionsEngine`, and the id service;
- a parser/writer in `ReciprocalMirror` (N-Quads → `GRAPH` blocks) and in the
  test/seed TriG splitter;
- the n3 rule reasoner behind CID resolution in `services/id`

([`utils/src/jsonld.ts`](../../packages/utils/src/jsonld.ts),
[`components/src/services/ReciprocalMirror.ts`](../../packages/components/src/services/ReciprocalMirror.ts),
[`test-utils/src/fuseki.ts`](../../packages/test-utils/src/fuseki.ts),
[`services/id/cid.ts`](../../services/id/cid.ts)).

The authentication cleanup removed the browser OIDC client
`@uvdsl/solid-oidc-client-browser` from `packages/components` and the root
`@solid/access-token-verifier` override from `sai-js/package.json`, but no `n3`
manifest changed (see
[SAI endpoint authentication](sai-endpoint-authentication.md) for that
migration).

`fetch-sparql-endpoint` keeps `n3` in `node_modules` regardless, so removing
direct manifests is dependency hygiene, not a functional requirement. The
recommended option is a **partial drop**: swap `Store`/`DataFactory` to
`@rdfjs/dataset`/`@rdfjs/data-model`, keep `n3` for the reciprocal-mirror, TriG,
and id-service tooling, and drop the remaining unused manifests. The
`application` manifest already dropped it; `services/id` is the one package that
cannot drop `n3` without replacing its reasoner. A full drop needs a replacement
N-Quads/TriG parser and writer. Tracked as issue #128.

## 3. Components and Temporal extraction

`packages/components` still contains both the non-component glue and all
Temporal code: 9 workflows and 9 activities under
`packages/components/src/temporal/`, plus `temporal/client.ts` and
`workers/main.ts`. There is no `packages/temporal-workflows` package
([`temporal/workflows/grants.ts`](../../packages/components/src/temporal/workflows/grants.ts),
[`workers/main.ts`](../../packages/components/src/workers/main.ts)).

Moving `temporal/*` out as-is creates a `components ↔ temporal-workflows`
cycle: handlers import the Temporal client and workflow definitions, while
activities import `builders/*` (which construct `SessionManager`,
`EnvJwkGenerator`, `PostgresKeyValueStorage`) and `ReciprocalWebhookStore`.
The recorded options are:

- **A (cleanest):** inject a `WorkflowStarter` port via Components.js; move
  services/builders and the builder-constructed component classes to a shared
  services package, re-exported by components for the generator.
- **B (smallest):** accept the circular workspace dependency; components keeps
  services/builders.
- **C (medium, not sufficient alone):** invert builders as factories taking
  component instances; must be combined with A for the workflow-start edge.

The same boundary discussion covers moving residual SAI rules out of components:
the `SaiPermissionsEngine` grant-evaluation predicates, the `hasAdminGrant`
marker checks that recur across the service layer and handlers,
`buildAdminGrants`, and the remaining `findRegistration` reads, which now go
through the registry-plane session methods rather than HTTP list-and-scan. See
[domain-logic-placement](domain-logic-placement.md) and issues #104–#107 and
#136.

## 4. JSON-LD context split and language-map frames

Reads use one global `dataModelContext` dictionary plus a per-model `*_TERMS`
frame list. That covers 12 of roughly 20 read models: the data-model entities
whose terms are listed and the activity decode. The seven language-map models
(`Role`, `WebIdProfile`, `SocialAgentRegistration`,
`SocialAgentInvitation`, the two access-need description models, and
`ShapeTreeDescription`) and `dataInstance` keep the context-wide frame plus
`projectNode`, because a language-map term cannot appear in a frame at all.

The options are recorded in
[`docs/jsonld.md`](../../docs/jsonld.md) §6.7, in increasing churn:

1. extend the per-model term lists to the language-map models with a
   container-stripped frame context, so the POJO and `pickLanguage` call sites
   stay unchanged;
2. give each model its own context (`pickTerms`/`modelContext`), which adds
   closure but no capability over option 1 and requires a write-path audit;
3. register a shared context object under a URL through the document loader,
   which is orthogonal to the first two.

Frames constrain reads only. Whatever is chosen, writes stay
global-context plus explicit wire picks. The remaining open items in
§8 are the duplicate-definition test across the bundled and per-model contexts,
the `@protected` rollout once data instances stop remapping `label`, an
assertion that every write payload key expands to a predicate, and `@import`
composition. None of these changes the current wire behaviour.

## 5. Organization lifecycle and context coverage

An organization is an agent with its own registry set and pods, and the only way into it
is [`resolveContext`](../../packages/components/src/services/Context.ts): the personal
context is returned unconditionally, while an org context requires the signed-in user's
registration of that org to carry a reciprocal `interop:hasAdminGrant` (`isAdminOf`).
Nothing in the API creates one; the two open items below are the gaps.

### 5.1 Creating an organization (TODO)

What exists: account bootstrap provisions exactly one account from a handle —
`AccountService.startBootstrapAccount` derives the WebID and both pods, and the workflow's
five find-first activities create the Fuseki datasets, the data bucket and key, the endpoint
records, the bootstrap TriG and the account records
([`services/Account.ts`](../../packages/components/src/services/Account.ts)). Organization
registry sets appear only as fixtures in the test environment
([`environments/data/registry.trig`](../../environments/data/registry.trig)), and
`test/org-context.test.ts` reads the seeded ACME and YoYo sets. There is no RPC, workflow,
or UI path that creates an organization, its registry set, or the first
`AdminAuthorizationGrant`.

Decision needed: whether an org is a second account the individual bootstraps, an
operator-provisioned account, or a new workflow; who owns the org WebID before the first
admin exists; and how the reciprocal marker is established in both registries so the
context can be switched into. Until then an org context is only reachable when someone
else has already registered the user as its admin.

### 5.2 Requesting access on behalf of an organization (TODO)

What exists: both request RPCs write into the selected context, so `recordAccessRequest`
stamps `actor`, `grantee` and `grantedBy` from `ctx.webId` and records the request in the
org's own registry set
([`services/ShareResource.ts`](../../packages/components/src/services/ShareResource.ts)).
The UI cannot reach that path: the "Request access" button, the "Access requested" state and
the Archive list are all rendered from `agent.accessRequestsSent`
([`views/DataRegistryList.vue`](../../ui/authorization/src/views/DataRegistryList.vue)), and
`getSocialAgents` fills that list only when the context is the signed-in user
([`services/SocialAgentRegistry.ts`](../../packages/components/src/services/SocialAgentRegistry.ts)).
The store passes `currentContext()` to `requestAccess`/`archiveAccessRequest`, so a view that
offered them in an org context would work
([`store/app.ts`](../../ui/authorization/src/store/app.ts)).

Decision needed: read the sent list from the selected context's activity registry (which
also makes org requests visible), or keep outgoing requests personal and add a separate org
request surface; and confirm that archiving an org request is an admin action, which the
context gate already implies.

### 5.3 Journeys still unverified in an org context

The org-context integration suite covers discovery, registry-set resolution, context
authorization, owner identity, admin gating and the last-admin guard, peer granted data, the
org's own data plane, sharing an org instance, and authorizing a social agent over the org's
data ([`test/org-context.test.ts`](../../test/org-context.test.ts)). The following are not
pinned in an org context, only in the personal one or not at all:

- authorizing an **application** over the org's data (the social-agent path is tested);
- approving or denying an incoming access request in an org context;
- listing and revoking the org's authorizations;
- role update, role delete and the membership regrant (only role creation and listing are
  tested);
- sharing an org resource with a **role**;
- language picking in either context.

No Playwright spec switches into an org context, so the context switcher, the org-owned
write paths and the org read plane are covered by integration and component tests only. The
journey-by-journey status lives in
[Supported user journeys and per-context availability](user-journeys.md).

## 6. Status summary

Specific-instance access requests (#135) are implemented and therefore no longer
listed here; see
[Access request wire profile and need resolution](access-request-profile.md).
The invitation duplicate check also landed: the write path now calls the SPARQL
invitation reader, so the accept path and the duplicate check share one
implementation. See [JSON-LD read/write layer](../data-model/json-ld-layer.md)
and [Data model entities](../data-model/entities.md) for the framing machinery
those readers use.

| Design | Current state | Where |
|---|---|---|
| Creation-metadata auditing | properties removed; replacement undesigned | #103 |
| `n3` reduction | direct dependency in five workspace packages plus `services/id`; partial drop recommended | #128 |
| Temporal extraction | all Temporal code still in components; cycle decision open | #136 |
| Residual components logic | engine predicates, admin marker, admin-grant materialization, session `findRegistration` reads | #104–#107 |
| JSON-LD context split | global dictionary plus per-model frames; language-map models still on the context-wide frame | `docs/jsonld.md` §6.7, §8 |
| Organization creation | no path; bootstrap covers the signed-in account only | this page §5.1 |
| Request access on behalf of an org | RPC writes to the selected context, but the UI affordances read a personal-only list | this page §5.2 |
| Org-context coverage | application authorization, request approval, listing/revocation, role update/delete, role sharing, localization unverified | this page §5.3 |

## Related pages

- [Supported user journeys and per-context availability](user-journeys.md) — the
  journey matrix these gaps belong to.
- [Access request wire profile and need resolution](access-request-profile.md) —
  the implemented specific-instance and plain LWS request paths.
- [Architecture overview](overview.md) — package topology and the dependency
  changes already made.
- [Domain-logic placement](domain-logic-placement.md) — service/workflow/AA
  boundary.
- [Federation constraints](federation.md) — what is still single-deployment.
- [Authorization revocation and grant projections](authorization-revocation.md)
  — reconciliation/backfill behavior.
- [Contexts and vocabulary terms](../data-model/context-and-terms.md) — the
  context rules the split would touch.
