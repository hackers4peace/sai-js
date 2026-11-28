---
type: testing
title: Integration test suite
description: The Dagger-driven integration suite — seeded environments/data, per-test re-seed, the waitForQuiescence/awaitGrantCompletion race-prevention helpers, and what each test file verifies.
tags: [testing, dagger, vitest, integration, race-prevention]
sources:
  - id: openwiki-source-11050270ee18c3cf0befcc2d
    resource: repo://.agents/skills/dagger/SKILL.md
  - id: openwiki-source-a8a954b9de2bc6c0b4ca5044
    resource: repo://.dagger/src/index.ts
  - id: openwiki-source-6028df227cf0c5e36d839191
    resource: repo://environments/data/registry.trig
  - id: openwiki-source-eaba5824f0a401694d9d16c1
    resource: repo://environments/temporal/dynamicconfig/development-sql.yaml
  - id: openwiki-source-8550437c8cb83e5ccf36217b
    resource: repo://packages/authorization-agent/test/get-reciprocal-grants.test.ts
  - id: openwiki-source-e00ad90a057384916ebd690e
    resource: repo://packages/authorization-agent/test/grant-generation.test.ts
  - id: openwiki-source-5f0cad26b57bfa61e0dea5c4
    resource: repo://packages/authorization-agent/test/registration-links.test.ts
  - id: openwiki-source-bc6348a5e5c2ba0a1275d82e
    resource: repo://packages/components/src/temporal/activities/webhook-delivery.ts
  - id: openwiki-source-4b9eeba4dd0aabcf86743edc
    resource: repo://packages/components/src/temporal/workflows/webhook-delivery.ts
  - id: openwiki-source-ab1ddd2d1ab0804acc7807d2
    resource: repo://packages/components/test/authorization-revocation-workflow.test.ts
  - id: openwiki-source-7ec61beaaf8b2a6cc1791916
    resource: repo://packages/components/test/check-equivalence-activity.test.ts
  - id: openwiki-source-88e59fc8baf4f02379e91f1d
    resource: repo://packages/components/test/check-equivalence.test.ts
  - id: openwiki-source-14f016a08950d02c04fe8380
    resource: repo://packages/components/test/cid-issuer-resolver.test.ts
  - id: openwiki-source-9b409abe21ade962fb73ed30
    resource: repo://packages/components/test/delegated-grants.test.ts
  - id: openwiki-source-23684c4afa0b096bb7c0aa5d
    resource: repo://packages/components/test/durable-webhook-emitter.test.ts
  - id: openwiki-source-d86eb75db262e88d8237c824
    resource: repo://packages/components/test/grants-workflow.test.ts
  - id: openwiki-source-5c8daa4a401350389ed2802c
    resource: repo://packages/components/test/id-jag-credentials-extractor.test.ts
  - id: openwiki-source-468c0b6b6d320c9192f23507
    resource: repo://packages/components/test/id-jag.test.ts
  - id: openwiki-source-015d2f3faf2ecfac16eafb8e
    resource: repo://packages/components/test/reciprocal-mirror.test.ts
  - id: openwiki-source-c4ce6c0448c661ad179c011a
    resource: repo://packages/components/test/reciprocal-sync.test.ts
  - id: openwiki-source-db0c82dfb6330be67f3f0dfc
    resource: repo://packages/components/test/sai-self-issued-access-token-verifier.test.ts
  - id: openwiki-source-ea587af8d26862f6d98de647
    resource: repo://packages/components/test/url.test.ts
  - id: openwiki-source-81028398d49b5413dde247f1
    resource: repo://packages/test-utils/src/fuseki.ts
  - id: openwiki-source-ddee6cdb17da2778a3b56d4c
    resource: repo://test/authorization-revocation.test.ts
  - id: openwiki-source-212161fae9d7487f1c2449de
    resource: repo://test/authorizations.test.ts
  - id: openwiki-source-825c895ab72bea7eb33edb2e
    resource: repo://test/check-equivalence.test.ts
  - id: openwiki-source-72256836fb28a2c54e04cb89
    resource: repo://test/federation-mirror.test.ts
  - id: openwiki-source-1bc7541f22daab19be8ab8ba
    resource: repo://test/invitation.test.ts
  - id: openwiki-source-6996f47c4d119fbaf101afe4
    resource: repo://test/roles.test.ts
  - id: openwiki-source-7ad586a19dd87e7248c02404
    resource: repo://test/seed.ts
  - id: openwiki-source-11c141224a72985968f722ac
    resource: repo://test/setup.ts
  - id: openwiki-source-681173e11e9e253d0432fde4
    resource: repo://test/share.test.ts
  - id: openwiki-source-8ecd23b5249188459642af00
    resource: repo://test/specific-instance-access-request.test.ts
  - id: openwiki-source-a84c119989783f13df4024fa
    resource: repo://test/temporal-idle.ts
  - id: openwiki-source-44922de4c3997ca2d1d53cd9
    resource: repo://test/util.ts
generated: { by: "pi", at: "2026-11-28T20:26:32.997Z" }
verified:
  - by: openwiki/0.7.3
    at: 2026-11-28T20:26:32.997Z
---

# Integration test suite

The `test/` workspace drives end-to-end verification against a real Dockerized
cluster (auth/registry/data/worker/temporal/fuseki/garage), not mocks. It runs
under **Dagger** via `npm run dagger:test` =
`vitest run --no-file-parallelism`, so one test file runs at a time in the test
container.

## Dagger pipeline

`.dagger/src/index.ts` defines the `SaiJs` object with service factories
(`postgresService`, `fusekiService`, `garageService`, `temporalService`,
`workerService`, `idService`, `authService`, `registryService`,
`dataService`) and a `testBase()` that assembles a node container mounting the
repo at `/sai`, binding every service by hostname, and setting env
(`CSS_FUSEKI_BASE_URL`, `CSS_ID_SPARQL_ENDPOINT`, `CSS_S3_ENDPOINT`,
`CSS_GARAGE_ADMIN_ENDPOINT`, `TEMPORAL_ADDRESS`). The registry and data service factories bind Temporal. The `test` pipeline
function runs a Temporal-reachability wait before `vitest run
--no-file-parallelism` (and accepts `--tempo-endpoint` so Dagger runs can export
OTLP to a host Tempo). `test/proxy.js` forwards local ports to the debug
services.

Run it from Devbox (the Dagger runner host variable is set there, not in a
plain shell) — `devbox run -- bash -lc 'dagger call
--tempo-endpoint=http://172.16.0.1:4318 test'`; use `--testFile=…` and
`--only=…` to narrow a run without rebuilding the cluster, and
`proxy-service … up --ports …` to attach the debugger. The details and the
inspector port map are in the repository's `dagger` skill
([`.agents/skills/dagger/SKILL.md`](../../.agents/skills/dagger/SKILL.md)) and
[Local development environment](../operations/development.md).

## Seed and per-test reset

`environments/data/registry.trig` holds every party's RegistrySet,
registrations, ACRs, and the Alice↔Kim reciprocal pair and YoYo admin marker
reused by tests; `environments/data/kv.json` seeds CSS's Postgres key-value
store with accounts, cookies, and pre-wired `activityWebhook`/`reciprocalWebhook`
channels. `test/seed.ts` (`prepareTestSeed`) maps the fixture per pod
(`fixturePodDatasets` + `splitFixtureByPod`), provisions one Garage bucket
and key per data pod with `seedObjectEndpoints`, and merges the generated
`objectEndpoint` records into the fixture. `test/setup.ts` calls it at module
load; its `beforeEach` first waits for Temporal to go idle
(`waitForTemporalIdle` in `test/temporal-idle.ts`) and then re-seeds the
key-value store and **every per-pod Fuseki dataset** (`seedFusekiDataset`,
which runs `DROP ALL` first). The Temporal barrier matters because a workflow
or webhook delivery started by the previous test can still write, and the seed
must not race it. Every test then starts from the pristine seed, wiping
leftover state and pending activities. The client-id document is PUT/DELETEd
directly in the test-client bucket in `beforeAll`/`afterAll`. The runner also
opens one root OpenTelemetry span per test, and shuts the SDK down in
`afterAll` so the tail export is flushed. The fixture split also backfills reciprocal mirrors at
seed time (`applyReciprocalMirrors`): for every pod whose registration graph
carries a `reciprocalRegistration` link it copies the peer's registration and
the grants linked from it into that pod's dataset. That models a **federation
that already exists and has been backfilled** — no invitation flow ever runs
for the seeded pairs, so nothing at runtime would create those mirrors and
removing the backfill would make every reciprocal read fail for fixture
reasons. It is fixture state, not a runtime replication path: runtime initial
replication is asserted separately by the invitation tests (see
[`architecture/federation.md`](../architecture/federation.md#the-reciprocal-mirror-in-detail)).
Note that it copies only `hasDataGrant` targets — children only when the
registration links them (the seed's acme → alice registration links only the
parent) — and does not synthesise parent links; a parent body may still carry
reverse `inheritsFromGrant` edges. Seeded **delegated child** generation is
therefore not exercised; source-tree reuse reads the grantor's own registry,
where the child body is present.

## Browser e2e

`ui/authorization/e2e` drives the real console in Chromium. The Playwright
config runs one worker serially against the dev stack (`make up`) at
`https://ui.auth.docker`; expect timeouts are 20 s because the first screen of a
run hits cold registry and data pods, and traces, screenshots and video are on
for every test (the report is published as the "journeys" page). The specs
cover access requests, authorizations, invitation acceptance, and the
vuejectron share flow; `e2e/support.ts` and `e2e/fixtures.ts` hold the shared
browser and seeding helpers. The specs are individual-context only: each signs a
seeded individual account in and never switches context, so the org-context
journeys are covered by the vitest and component suites instead — see
[Supported user journeys and per-context availability](../architecture/user-journeys.md)
for which journey each spec covers.

Run it under Dagger so the stack is provisioned in the same pipeline:
`dagger call playwright [--grep="<title regex>"]` fails on a red test, while
`playwright-report` runs the same suite, never fails, and returns the HTML
report plus `test-results`. Export it with `--wipe` because `export` merges into
a reused host directory. The e2e fixtures re-seed through
`node /sai/test/seed.ts --serve` before each test, the same seed the vitest
suite uses.

## Race prevention

`test/util.ts` owns the barriers that make the async workflow machinery
deterministic:

- `waitForQuiescence(webIds)` — waits until none of the webIds has pending
  activities (registry entries without a matching completion) for two
  consecutive polls; a transient registry 500 counts as unsettled.
- `awaitGrantCompletion(authFetch, registrationId, webIds, trigger)` — the
  listen-first barrier: open the registration notification stream, run one
  RPC trigger, await the registration `Update`, then wait for quiescence
  (the `Update` fires mid-chain, before the parent workflow's completion tail).
- Category-specific `waitFor*Completion` helpers wait for the matching
  completion activity, and `openNotificationStream`/`openEventsStream` open
  listen-first streams (no replay).

`openNotificationStream` reads the CSS **streaming notification** channel,
whose lines are NDJSON of expanded JSON-LD (`test/util.ts` parses each line);
`openEventsStream` reads the separate `/.sai/events` NDJSON stream. Both must be
opened *before* the trigger, because neither replays.

The black-box suite does **not** read replica graphs while asserting a product
outcome. `roles.test.ts` and `share.test.ts` assert instead on the authoritative
sides: the grantor's own registration links the grant (local), the source grant
body is read with the data owner's session, and the grantee-facing result comes
from `ListDataRegistries` with the grantee's context (the RPC behind the UI's
"data of <peer> that I can see" view). That RPC can be served from the grantee's
mirror, so it is polled with `waitFor`: replication is webhook-driven and can lag
the barrier's registration `Update`.

`test/util.ts` also exposes `localMirror(session, peerId)` — it resolves the
peer's registration of `session.webId` through the reading side's own SPARQL
plane, so a missing replica fails with `Node <iri> not found in framed output` —
and `rpcCall(payload, cookie)`, which unwraps the Effect RPC envelope (200 +
`Success`) so assertions go through the public surface.

## The one replica-reading file

`federation-mirror.test.ts` is the only file that reads replica graphs directly,
because the replication contract ("the grantee's local copy of the peer's
registration and of every grant linked from it is present and current") has no
product surface of its own — a missing replica only shows up later as a
wrong/empty view. It asserts that a seeded pair starts with a complete replica
(every linked grant body resolves) and that a grant write converges the replica
to the peer's authoritative link set, with the grant semantics the delegation
path needs (`hasDataInstance`, `scopeOfGrant`, `accessMode`). No test writes a
mirror.

The invitation suite additionally asserts both legs of a **runtime-created** pair
(no seeded relationship) are mirrored once their completion activity is done —
the runtime counterpart to the fixture backfill.

No test writes the reciprocal mirror. Delegated grants are local projections
and are asserted through the grantor's own registry and the grantee-facing RPC,
not through a separate issuer-side replica.

The Temporal default activity retry policy is `maximumAttempts: 1`, but the
webhook-delivery and reciprocal workflows set explicit retry policies. The
webhook path retries transient failures up to 10 attempts and stops on
permanent 4xx responses.

## Package-level webhook tests

`packages/components/test/durable-webhook-emitter.test.ts` covers the emitter
enqueue arguments and queue, the direct-POST fallback when the enqueue fails,
`postWebhook` status classification (`400`/`410`/`413`/`415`/`422` permanent;
other 4xx, 5xx, network retryable), and the `410` response from both webhook
handlers for an unknown `sendTo`.

## Package-level replication tests

These run under `npm test` (vitest projects under `packages/*`) and may mock;
the black-box `/test` suite may not.

- `packages/components/test/delegated-grants.test.ts` mocks
  `@temporalio/workflow` and asserts the consumer's contract: the exact order
  replicate → regenerate → complete, the mirror child carrying the
  `reciprocal-registration` task queue and the consumer payload,
  `updateDelegatedGrants` receiving no `activityId`, burst coalescing into one
  pass, a mid-flight signal re-draining with a fresh mirror, the idle no-op, the
  **terminal** case (a `peerGone` mirror result completes the batch with no
  regeneration), the sweep's drift arm (re-derive every registered grantee with
  nothing pending), the mirror-completeness arm repairing an incomplete mirror
  before the drift pass, and the forced sync (start-or-signal) used by
  `reconcilePeerMirrors`.
- `packages/components/test/reciprocal-sync.test.ts` pins the failure
  classification of `syncReciprocalMirror` against a stubbed session and service:
  `404`/`410` **on the reciprocal** drops the replica and returns `peerGone`;
  a `404` on a *linked grant* stays retryable and keeps the replica;
  `401`/`403`/`500`/network reject; a registration without a reciprocal link is
  a no-op.
- `packages/components/test/check-equivalence.test.ts` covers the pure
  comparison: field equality and set normalization, ignored ids/derived links,
  flat and embedded tree builders (order, n-depth, missing child, orphan,
  mismatched parent), subtree equality, and greedy one-to-one pairing with the
  child correspondence.
- `packages/components/test/check-equivalence-activity.test.ts` covers the
  activity's local-only body loading, source and delegated subtree reuse,
  missing delegated child → fail closed, source/delegated pools paired
  independently, and delegated index addressing.
- `packages/components/test/grants-workflow.test.ts` pins the value-based
  workflow contract: a non-empty result skips storing/requesting and re-links
  every reused IRI (parents + children) in the full-set registration PATCH; the
  projection GC (partial replacement, deny as the empty desired set, own-registry
  orphan scan, missing bodies), and delete-before-create ordering through the
  owner-session closure.
- `packages/components/test/authorization-revocation-workflow.test.ts` asserts
  the revocation workflow's order — delete the DataAuthorizations, resolve the
  grantee kind, reconcile each expanded grantee, complete — including role-member
  fan-out.
- `packages/authorization-agent/test/grant-chain.test.ts` covers the chain
  predicate and closure: scope/mode/instance coverage, multi-hop chains, cycle
  rejection, replacement re-anchoring, and `invalidGrantsAfterRemoval`.
- `packages/authorization-agent/test/registration-links.test.ts` covers the
  one-query link reads: `hasAdminGrant` presence from the resource graph and its
  `meta:` twin, and `getLinkedGrantOwners` returning the distinct owners behind
  the linked grants (skipping links without bodies).
- `packages/authorization-agent/test/get-reciprocal-grants.test.ts` pins the
  batched grantee-side read: the link set from the `meta:` twin plus every body in
  exactly two queries, links without bodies skipped, the reverse
  `inheritsFromGrant` edge surfacing as `hasInheritingGrant`, and no body query
  when nothing is linked.
- `packages/components/test/reciprocal-mirror.test.ts` mocks
  `fetch-sparql-endpoint` and drives `updateReciprocalMirror` /
  `deleteReciprocalMirror` against a scripted mirror. It asserts the oracle
  reads both the resource graph and its `meta:` twin, that a linked-but-absent
  grant body is re-fetched while present ones are skipped, that the newly
  linked grant is fetched, and that drops cover the `meta:` twins.
- `packages/authorization-agent/test/grant-generation.test.ts` serves a
  mirror-only fake transport and a `deps.fetch` stub that throws on any call,
  so it proves delegated-grant generation never dereferences a peer. It also
  pins the peer-side read count per regeneration, the field carry-over and
  shape-tree matching, both `MirrorIncompleteError` kinds (registration and
  grant), the child-grant delegation through the parent's reverse
  `inheritsFromGrant` edge, and that registration bodies are found in `meta:`
  graphs.

## Package-level LWS and org-context tests

- `packages/components/test/id-jag.test.ts` — ID-JAG issuance and token-handler
  audience policy: storage/UAS base URLs, the auth base URL, `.sai` interaction
  URLs under it, `.sai` URLs of configured peer UASs, and rejection of
  lookalikes and unknown peers.
- `id-jag-subject-token-verifier.test.ts` — ID-JAG verification, `typ` pinning,
  exact audiences for storages, `audiencePrefix` for the auth verifier, and the
  trusted-issuer vs CID paths.
- `id-jag-credentials-extractor.test.ts` — the `.sai` extractor: verified
  subject→agent mapping, optional access claim, and no claim on a request
  without a Bearer token (the public fallback).
- `sai-self-issued-access-token-verifier.test.ts` — first-hop token: `at+jwt`
  pinning, DPoP key binding, issuer/audience, HTTPS identifiers, and the
  access-token subject type.
- `cid-issuer-resolver.test.ts` — CID document parsing (JSON and Turtle), the
  `lws:OpenIdProvider` endpoint match, `id === sub`, JWKS discovery via OIDC
  then LWS metadata, and the fail-closed cases.
- `url.test.ts` — `saiAudience` (agent discovery vs full request URL),
  `isWithinBaseUrl` (lookalike origins, sibling paths, malformed URLs), and
  `isSaiUrl`.
- `access-claim.test.ts`, `grant-policy.test.ts`, and
  `policy-engine-claim.test.ts` — claim parsing, coverage semantics, and the
  claim-first policy engine.
- `storage-exchange-access-policy.test.ts` — owner/admin scope minting and
  claimless denials.
- `admin-impersonation.test.ts` — the read-only org impersonation authority.
- `admin-sparql-endpoint.test.ts` — `?pod` ownership resolution and 403s.
- `peer-data.test.ts` — peer document and instance reads through the storage
  fetch.
- `lws-live.test.ts` — live LWS metadata/discovery behavior.
- `http-capture.test.ts` — token/body capture, redaction, and the exclusion of
  `application/x-ndjson` / `text/event-stream` bodies so a stream is never
  buffered by the capture wrapper.
- `plain-lws-access-request.test.ts` — plain LWS request detection, the
  Asset/AssetCollection mapping onto instance, registration, and shape-tree
  needs, grouping by action set, and the constraint/assignee/source rejection
  paths.
- `need-based-access-request.test.ts` — ODRL need parsing: multi-permission
  instance needs, registration and shape-tree needs, inherited nesting, action
  normalization, mixed-target rejection, and constraint rejection.

## Coverage

The per-file inventory below is the test-side view: which file proves which journey, and
which facts about a file matter when reading it. Journey semantics, per-context status, and
the Playwright counterpart of each row live in
[Supported user journeys and per-context availability](../architecture/user-journeys.md).

| Test file | Journey |
| --- | --- |
| `account-creation.test.ts` | create an account |
| `agent-discovery.test.ts`, `discovery.test.ts`, `agents.test.ts` | discovery and registrations |
| `authorization.test.ts` | authorize an application, approve a request, deny |
| `access-request.test.ts` | request access |
| `specific-instance-access-request.test.ts` | request access with instance scope and the plain LWS shape |
| `authorizations.test.ts` | inspect authorizations |
| `authorization-revocation.test.ts` | revoke authorizations |
| `share.test.ts`, `roles.test.ts` | share a resource, manage roles |
| `invitation.test.ts` | invite and accept a peer (personal and org) |
| `personal-admin.test.ts`, `admin-events.test.ts`, `org-context.test.ts` | manage admins, work in an org context |
| `reciprocal-webhook.test.ts`, `federation-mirror.test.ts`, `reconciliation.test.ts` | propagate grants to peers |
| `lws-auth.test.ts`, `access-grants.test.ts`, `impersonation.test.ts`, `policy-engine.test.ts`, `key-scoping.test.ts` | consume grants at a resource server |
| `check-equivalence.test.ts` | grant reuse behind sharing and revocation |
| `services.test.ts`, `registry-invariant.test.ts` | deployment and storage invariants |

Test-side facts that stay with the file rather than the journey:

- `federation-mirror.test.ts` is the only file that reads replica graphs directly; every
  other file asserts through a public RPC after the `done` barrier.
- Revocation assertions wait on `waitForActivityCompletion(acme, 'AuthorizationRevoked')`
  before reading the registries, because the workflow deletes the DataAuthorizations,
  reconciles the projections, and only then completes, so an earlier read can observe a
  half-finished revocation.
- The owner `RevokeGrants` RPC suite (`revocation-rpc.test.ts`) was removed with that RPC;
  revocation is exercised through `authorization-revocation.test.ts` and the boundary cases.

## Residual limits

The measures serialize and wait — they do **not** fix product-side races: a
workflow iterating authorizations still 404s on a just-replaced/deleted
authorization (stale `ldp:contains` after `replaceDataAuthorizationsForGrantee`;
CSS SPARQL-backend `dcterms:modified` metadata corruption). Iterators
(`findAuthorizationsForAgent`, `dataAuthorizations`) have no 404/410 tolerance
yet.

The remaining **mirror-freshness**, unregister-deletion, backfill/drift-scan,
and S3 orphan/account-deletion cases are tracked as issue #131. Cross-pod S3
key isolation (`key-scoping.test.ts`), the admin `?pod=` ownership gate, and the
reconciliation mirror arms already exist. The mirror-freshness case can lean on
the consumer's ordering: `done` on a `DelegatedGrantsUpdated` activity implies
the mirror write happened, so an assertion after the barrier needs no extra
polling.

## Related pages

- [Supported user journeys and per-context availability](../architecture/user-journeys.md)
  — the journey matrix these files prove.
- [Sequence and discovery flows](../temporal/sequence-views.md) — the views the
  suite asserts against.
- [Authorization UI](../ui/authorization-ui.md) — the Playwright surface.
