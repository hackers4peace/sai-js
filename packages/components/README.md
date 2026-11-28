# SAI components

[![CI](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-js)](https://github.com/janeirodigital/sai-js/blob/main/LICENSE)

Community Solid Server components for the SAI authorization agent, registry, data, and id services. The package contains the HTTP handlers, the services layer behind the RPC API, Temporal workflows and activities, the LWS token-chain pieces, access-control readers, and per-pod storage routing. It builds with `tsc` and `componentsjs-generator`.

## HTTP handlers

`ApiHandler` serves the Effect RPC API. It resolves the account from the `.account` cookie and runs the RPC inside a `sai.rpc.handle` span so the outgoing data, registry, CID, and shape-tree spans nest under it.

`AgentIdHandler` serves the agent-id document. The body stays public, and an admin of the org gets a private `Link: <registrySet>; rel="interop:hasRegistrySet"` header on documents that are not their own.

`AccessRequestHandler` serves `/.sai/access-requests/<base64url(owner)>`. POST dispatches need-based access requests; GET and HEAD are a facade over the owner's `AccessRequestRegistry`, fetched with the owner's session. It accepts the plain LWS ODRL request shape and maps it to the embedded need model, while keeping the SAI preconditions that the requester's UAS is the client and the requester is a registered social agent. Missing credentials are a 401.

`AccessGrantHandler` serves the read-only owner-scoped view at `/.sai/grants/<base64url(owner)>`. It exposes only grants issued by the registry owner. An authorization-agent or UAS client sees grants where the authenticated user is the assignee or assigner; any other client sees only grants where the client is the assignee and the authenticated user is the assigner. Mirrored peer grants are not exposed, and role grants are already materialized per member.

`InvitationHandler` accepts an invitation. It pre-mints the registration id and writes the `agentRegistrationAdded` activity only when the registration does not exist yet, then records the accepting agent on the invitation.

`EventsHandler` serves `GET /.sai/events` as an NDJSON stream. It resolves the account's first linked WebID from the cookie, registers on the `ActivityEvents` bus, sends a heartbeat every 30 seconds, and flushes the response headers with an initial heartbeat. `NdjsonNotification` expands CSS notifications with pinned IRIs and reimplements the streaming handler so the stream advertises `application/x-ndjson`.

`AdminSparqlHandler` serves the query-only org endpoint at `/.sai/sparql-admin/<base64url(org)>`. It accepts only the HTTP `QUERY` method and `application/sparql-query`, authenticates with an ID-JAG Bearer token, and forwards to the org's registry pod or a `?pod=` target that belongs to the org. SELECT and ASK return SPARQL JSON; CONSTRUCT and DESCRIBE return JSON-LD.

`AdminImpersonationAuthority` implements read-only admin impersonation of an organization. The admin must hold the org's `interop:AdminGrant` with `interop:scopeOfAdminGrant interop:DataRegistry`, and the claim is derived from the organization's grants and narrowed to `odrl:read`. The org's own storages are rejected because their exchange would mint an owner token.

`RootStaticAssetGuard` stops the root static asset from shadowing pod roots on subdomain servers. `AccountCookieMetadataWriter` writes the account cookie as `SameSite=None; Secure` so cross-site UI requests work.

## Sessions and the token chain

`SessionManager` caches storage-scoped fetches per agent and storage and impersonation fetches per admin, organization, and peer storage. It builds the self-issued DPoP-bound credential, routes `.sai` requests through an ID-JAG fetch, and routes data and registry requests through the two-step LWS chain. The shared lazy endpoint store opens one Postgres pool for the worker and the test harness.

`SaiSession` wraps one self-issued credential. The credential is presented only to the agent's own UAS in the token exchange. `.sai` requests carry the resulting ID-JAG; storage requests carry the LWS access token. There is no DPoP proof on the `.sai` hop.

`buildSaiSession` and `buildOidcSession` expose the session; `buildLwsFetch` builds a storage fetch for tests and callers that already hold a credential. `buildCredential` exports the credential and its DPoP key pair.

`IdJagIssuer` signs ID-JAGs with the same JWK generator as the Solid-OIDC tokens, so `/.oidc/jwks` already publishes the key storages verify against. `IdJagTokenHandler` implements the token endpoint and accepts only a DPoP-bound access token or an incoming ID-JAG. It rejects a regular ID token.

`IdJagSubjectTokenVerifier` checks the `typ` header first, then the audience, issuer trust, signature, and temporal claims. Issuers are trusted from a configured list or from the subject's CID document. There is no `solid:oidcIssuer` fallback. `SaiSelfIssuedAccessTokenVerifier` verifies the first-hop `at+jwt` locally and checks `cnf.jkt`.

`CidIssuerResolver` resolves the trust chain through the subject's LWS CID document to the issuer's JWKS and fails closed. `IdJagCredentialsExtractor` accepts the ID-JAG as a Bearer token and leaves anonymous requests to the public fallback.

Admin impersonation and storage exchange share the claim validators. `DelegatedAccessClaimValidator` checks that an incoming delegated claim stays within a grant in the assigner's own registry. `OwnerAccessClaimValidator` closes the final claim over the owner's source grant. `verifyAccessClaim` expands only the `access` subtree with the bundled ID-JAG context, requires one storage and a shape tree per target, and accepts the legacy assigner field. `rewriteAccessClaim` drops the hidden assigner and grant ids and remaps internal parent links to fresh policy ids.

## Access control

`SaiAuthorizationManager` never derives a parent from the URI path. Flat storage keeps containment in `lws:partOf`, and a missing parent denies. It resolves grants from the storage owner's registry pod, not the data pod.

`SaiPermissionsEngine` evaluates token claims and registry grants. A claim always wins over a scope, so an owner or admin who presents a narrower claim gets exactly that claim. Admin scope is read-only. A claimless and scopeless token is denied on a data storage. Public grants are evaluated by `PublicPermissionReader`, never as a fallback for a claim or scope. The engine reports only granted modes, because a `false` mode would veto the public reader. LDP Append is derived from Create on a container. Token claims are converted to the same `lws:access` graph the registry path uses, with a synthetic grant root per policy and inherited modes resolved inside the claim.

`StorageExchangeAccessPolicy` runs only at exchange time. A claimless exchange mints `scope: owner` with all modes for the storage owner using its own UAS as client, or `scope: admin` with read-only access for a DataRegistry-scoped AdminGrant holder. Every other claimless exchange is `invalid_grant`. A present access claim is the authority, so the handler does not mint a scope alongside it.

`grant-policy.ts` converts an ODRL policy into the grant read model and checks claim coverage, not equality. A delegation step may narrow scope, actions, or selected instances, but every claim field must stay within the grant.

## Storage routing

`RoutedSparqlDataAccessor` and `RoutedS3DataAccessor` resolve a resource to its pod through the `StorageLocationStrategy` and the endpoint registry, then delegate to a cached accessor per endpoint or bucket. There is no shared endpoint or bucket. A resource outside any pod is a 404; a pod with a missing endpoint record is a 500, so an outage cannot widen the scope. `HybridDataAccessor` sends metadata and containers to the SPARQL plane and binary data to the object plane. `S3DataAccessor` is binary-only.

`PodEndpointStore` keeps the internal SPARQL endpoint for every pod and the S3 endpoint for data pods. Records point at the pod URL and carry the owning account id; WebID finders resolve the account first. IRI lookup uses the longest pod-URL prefix.

`GarageAdminClient` wraps the Garage v2 administration API for account provisioning. `ensureBucket` is find-first, `createKey` returns the only readable secret, and `allowBucketKey` sends all three permission flags. `PostgresKeyValueStorage` ensures its database and table, then iterates rows with a cursor. `CustomWebIdStore` adds the reverse WebID-to-account lookup.

## Webhooks, events, and activity workflows

`ActivityEvents` is an in-memory bus from an activity container to open UI NDJSON streams, keyed by WebID. Writes are fire-and-forget so a slow stream cannot delay a webhook response.

`ActivityWebhookHandler` receives Activity Registry container `Add` notifications, fetches the activity, decodes it with the API-message schema, and starts the matching workflow. Delivery is at-least-once, so the workflows tolerate duplicates. A channel whose WebID is not the registry owner is an admin observer channel: it only receives forwarded events into the admin's own stream. The owner channel runs the workflows. The handler forwards the event before dispatch, so every Add produces a stream line, including silent declines. `startOrSignal` handles the AlreadyStarted and closed-run race for per-target consumers.

`ReciprocalWebhookHandler` records only the `delegatedGrantsUpdated` activity on an Update. Mirror maintenance and delegated-grant regeneration run in the per-peer consumer, not in the handler.

`DurableWebhookEmitter` hands notifications to the `webhook-delivery` queue and falls back to a direct POST if enqueueing fails. It sends no Authorization or DPoP headers because receivers use `sendTo` as the capability URL.

`ActivityWebhookStore`, `ReciprocalWebhookStore`, and `UiPushSubscriptionStore` are initialized account-login stores. The webhook handlers answer 410 for an unknown channel.

## Services layer

`resolveContext` returns the resolved context for a request. The session is always the signed-in user's own authorization agent. The personal context targets the user's registry set. An org context is allowed only when the user is an admin of the org, targets the org's registry set, and owns writes as the org WebID. No second org session is built.

The context carries the owner-scoped endpoint allowlist and a storage fetch. In an org context that fetch presents the admin's credential for the org's own pods (read-only `scope: admin`) or performs read-only org impersonation for peer storages.

`AccountService.startBootstrapAccount` derives the account IRIs and starts the bootstrap workflow with a stable workflow id, so a duplicate RPC reuses the running or previous execution.

The registry services read through `sparqlTransportFor`: personal contexts use the session's internal endpoint, org contexts use `/sparql-admin`. Application, social-agent, invitation, role, and data-registry listings all come from the registry plane. Shape-tree labels are resolved once per distinct tree and fall back to the tree IRI.

`Authorization` builds the RPC-to-domain adapter, records granted and denied activities, and implements the revocation producer. Revocation expands the inheritance closure at write time and writes one `AuthorizationRevoked` activity per grantee. The activity carries refs and a grantee, so it survives deletion of the referenced resources. The workflow deletes the authorizations and reconciles the grant projections.

`ShareResource` builds the share activity. It pre-mints the DataAuthorizations without writing, writes one `AuthorizationGranted` for all grantees, and lets the parent workflow fan out one child per grantee. In an org context it pre-reads the instance, child registrations, and existing access through `/sparql-admin`.

`ReciprocalMirror` keeps read-only local copies of each peer's registration and grants, in graphs named after the resources. It is written only by server-side sync. Grants are immutable, so a present graph is current; a missing linked graph is a mirror gap. Updates replace whole graphs and cover the resource graph and its `meta:` twin. The no-op guard writes nothing when the link set is unchanged and every body is present.

`peerData` reads peer documents through the context's storage fetch. For an org context, the instance's registration is resolved from the context's grants, not from the peer's `meta:` graph, because storage isolation denies that auxiliary read.

## Temporal workflows

Activity-first writes are the common pattern. The RPC or handler writes an activity with the pre-minted ids and returns a pending acknowledgement. A workflow materializes the resources at those ids, then writes a completion. Activities are never mutated. Duplicate completions are accepted.

Workflow completion is owned by the orchestrator, not the children. `processAuthorizationGranted` groups the embedded DataAuthorizations by grantee, fans out one child per grantee, and completes only after every child succeeds. Role, admin, invitation, and share workflows mark done only after all of their steps succeed.

`processDelegatedGrantsUpdated` is the per-peer consumer. Each drain replicates the mirror on the reciprocal queue, regenerates the delegated grants, and then completes the drained activities. A `peerGone` result skips regeneration because there is no peer source left. A forced sync or the reconcile signal runs the same steps without a pending activity. The consumer waits for a signal before exiting.

`reconcileActivities` is the sweep. It reprocesses pending activities, repairs missing or incomplete reciprocal mirrors, and re-derives every registered grantee's grant projection from the authorization state. Deletes happen before creates, and unchanged trees and link sets are no-ops.

Account bootstrap runs as a workflow with five find-first activities: Fuseki datasets, the data-pod bucket and key, endpoint records, the bootstrap TriG, and the account records. Garage provisioning happens on the worker, never on the auth server.

Workflow code runs in the Temporal sandbox, so it imports only `@temporalio/workflow` and keeps the needed constants inline. Webhook delivery retries network and 5xx failures and stops on permanent 4xx responses.

## Tracing

Tracing is opt-in. `SAI_OTLP_ENDPOINT` wins over the standard OTLP variables because Dagger injects its own endpoint into every container. `OTEL_SDK_DISABLED` and `OTEL_TRACES_EXPORTER=none` turn tracing off. When the gate is closed, no OpenTelemetry module is loaded.

CSS servers use the synchronous `preload.cjs` with `--require`, because an `--import` bootstrap does not reliably register instrumentation before CSS builds its server. The worker and test runner use the async `bootstrap.ts`.

The exporter uses a `SimpleSpanProcessor` so the tail spans survive a Dagger service teardown. The SDK provider is published on `globalThis` because ESM components could not reach the provider through the OpenTelemetry API registry. `withEffectTracing` parents the Effect RPC spans into the active OTel trace.

Header and body capture are opt-in. Headers require `OTEL_CAPTURE_HEADERS=true` and can include authorization and cookie values, so enable it only with a trusted collector. Bodies require `OTEL_CAPTURE_BODIES=true`, are capped, and redact JWTs unless `OTEL_CAPTURE_RAW_TOKENS=true`. Server request bodies are deliberately not captured; the client span carries the payload.

## Known gaps

- `ApiHandler` still needs a better error when the account cookie is missing.
- `temporal/client.ts` still needs CSS initialization and a configured Temporal address.
- The CSS SPARQL backend has a `dcterms:modified` race when several resources are PUT concurrently in one container, so grant and authorization writes are serialized.
- `storeAccessGrant` relies on the identifier strategy's retry policy for duplicate creates.
- `createAcr` needs better error handling and should surface discovery failures instead of leaving the UAS id undefined.
- `SaiPermissionsEngine` still needs decisions for multiple valid grants, multiple parents of different types, and registration-scoped matching.
- `InvitationHandler` still needs the client-id check for an authorization agent.
- `Authorization` still needs clarification for the Inherited case, the user's profile label, and the `id`/`agentId` naming.
- The application and social-agent registries still need validation for missing profile components.
- The webhook handlers need unsubscribe handling and sender verification. Delivery is at-least-once until an `Idempotency-Key` is added.
- `deleteReciprocalMirror` is dormant; the unregister flow that should call it does not exist yet.
- `uriTemplates.ts` still reads deployment values from environment variables instead of a config-backed class.
- Peer instance content remains an HTTP read and can 403 for non-owners; grant and registration views resolve through SPARQL instead.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
