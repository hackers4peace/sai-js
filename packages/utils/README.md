# Interop utils

[![CI](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![npm version](https://badge.fury.io/js/%40janeirodigital%2Finterop-utils.svg)](https://www.npmjs.com/package/@janeirodigital/interop-utils)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-js)](https://github.com/janeirodigital/sai-js/blob/main/LICENSE)

Shared helpers for JSON-LD framing, LWS discovery, storage identifiers, auth, notifications, and tracing. Network helpers take a `WhatwgFetch` argument, so callers control the fetch implementation.

## JSON-LD

`jsonld` resolves the CommonJS/ESM interop for jsonld.js once. Import it from this package instead of importing jsonld directly; `fromRDF`, `toRDF`, `expand`, and `frame` are available either way.

`fetchJsonLd` returns expanded JSON-LD with absolute IRIs. The base is the response's final URL after redirects, not the requested IRI, so downstream code never needs a base. The request prefers the LWS profile (`application/ld+json; profile="https://www.w3.org/ns/lws/v1"`) and retries with plain `application/ld+json` on 406 or 415. When an LWS-only server answers a container with the JSON page listing (`items`, `totalItems`, no container RDF), the helper refetches it as `text/turtle` and converts that. It throws `HttpStatusError` on a non-2xx response, on a response without a URL, and on a relative IRI that survives expansion.

`expandedJsonLd` expands a write document and asserts absolute IRIs. Write bodies carry no `@context`. `putJsonLd` sends the expanded body and merges extra headers. `toStore` and `toNQuads` convert a document through the same loader. `parseJsonld` parses JSON-LD text into an N3 store. `withContext` attaches a context to a node object. `loader(decode)` returns the `(id, fetch)` wrapper used by the model packages.

`localDocumentLoader` resolves bundled contexts before the network. The bundle includes LWS v1, ODRL 2, SAI (`interop-context/v1`), the ODRL ID-JAG context, the Solid OIDC context, the older notifications context (`notifications-context/v1`), and CID v1. Anything else is fetched. The same loader is exported as `documentLoader`. Token verification never fetches a remote context because the ID-JAG context is bundled.

`fetchJsonLd` records the raw wire document on its span, `frameDoc` records the framed payload, and `putJsonLd` records both the framed object and the expanded body. The attributes are set only when the span is recording.

## Framing

`buildFrame` creates a frame for one node from a context. Every property term gets `@embed: '@never'`, so references stay plain IRI strings and the framing algorithm still resolves `@reverse`. Absent single-valued terms get `@omitDefault: true`, so framed nodes carry no `null`. Set-container terms rely on `@container` and need no default. `overrides` merge over the computed entry, which keeps the omit-default behavior.

`frameFor` builds a model frame with `@explicit` over the model's term list. `@type` is emitted without being listed. Explicit mode does not propagate into embedded child nodes, so a nested `@embed: '@always'` subframe keeps all of the child's properties. The function throws for a term the context does not define and for a language-map term, which `@explicit` cannot express.

`frameDoc` frames one node. `frameMatches` runs a selector frame without `@id` and returns every match. `frameNodes` frames several subjects in one call; unlike an embedded child, a top-level match resolves its `@reverse` terms. `frameNode` builds a frame from `FrameNodeOptions` and returns a normalized `FramedNode`.

Normalization strips the embedded `@context`, guarantees `id`, and fills `[]` for every declared set term that is absent. The fill matters for `@reverse` and `@type: '@vocab'` set terms, which framing omits even though their container says `@set`.

`projectNode` keeps `id`, `type`, and the model's terms and drops everything else. `opt`, `required`, and `strs` read single and multiple values; `required` throws instead of returning `''`. `framedValue` unwraps plain strings, literal objects, and node references. A language map indexes literals by language tag, with untagged values under `@none`; `pickLanguage` chooses a preferred language, then `@none`, then the first entry.

`findNodeIdByType` returns the first node of a type and throws when none exists. `documentValues` walks the expanded document and collects one predicate's values across every node. Use it when a value lives on another node, not on the framed focus node.

## Contexts and terms

`saiContext` is the bundled SAI wire context (`https://www.w3.org/ns/solid/interop-context/v1`). It defines the `interop:` terms used by the frozen access request and grant payloads, so compaction emits bare keys. LWS and ODRL terms come from the composed contexts.

`odrlContext` is a bundled ODRL 2 context with one local change: `uid` maps to `odrl:uid` with `@type: '@id'` instead of `@id`, so a node can carry both `id` and `uid`.

`lwsV1Context` is a bundled copy of the LWS v1 context from `lws-test-suite`. It is not published upstream, so the package resolves it locally. Local fixes cover `odrl:assignee` as an IRI, a scoped `odrl:target` context for `lws:value`, a top-level `storage` term, no top-level `@protected` so LWS, ODRL, and SAI can compose, and `@set` containers on `type` and `access` in the `AccessGrant` and `AccessRequest` scoped contexts.

`accessClaimTerms` holds the terms shared by grants, access requests, and the ODRL `access` claim carried by ID-JAGs and access tokens. `odrlAccessContext` composes LWS v1, ODRL, SAI, and those terms. `odrlIdJagContext` wraps the same context for `ODRL_ID_JAG_CONTEXT`. Only the `access` subtree is JSON-LD; the other JWT claims are OAuth claims and must not be expanded with it.

`contextTerms` turns a context into a token map. `contextIndex` resolves term IRIs and the reverse lookup, and keeps the first term when a context repeats an IRI. The context is the only term source. `contextIndex` skips keywords, `id`, `type`, and reverse terms; `contextTerms` skips only the keyword and `id`/`type` aliases. A term value may be an absolute IRI, a compact IRI resolved through the context prefixes, or an object with `@id`.

`CONTEXT` and `CONTEXT_IRI` in `terms.ts` come from `odrlAccessContext`. `ScopeOfGrant`, `AccessMode`, `AccessNecessity`, `AccessProfile`, and `GrantClass` are typed views over it. `asScopeTerm`, `asAccessModeTerm`, `asAccessNecessityTerm`, `asAccessProfileTerm`, and `asGrantClassTerm` return `undefined` for an unknown value. `scopeIri` and `accessModeIri` return the IRI for SPARQL and RPC boundaries.

## Namespaces

`namespaces.ts` exports vocabulary objects from `rdf-vocabulary`: `INTEROP`, `NOTIFY`, `RDF`, `RDFS`, `LDP`, `LWS`, `SAI`, `ODRL`, `ACL`, `SHAPETREES`, `XSD`, `SKOS`, `ACP`, `SOLID`, `OIDC`, `SPACE`, and `AS`.

`LWS.contains` and `LWS.partOf` carry flat storage containment in metadata, independent of the URI path. `ACCESS_ACTIONS` is the allowed `interop:accessMode` set: `odrl:read`, `odrl:modify`, `lws:create`, and `odrl:delete`. ACL terms are for ACR and ACP metadata only. `AS` holds the activity classes and `actor`, `object`, `target`.

## Discovery

`RequestError` and its subclasses carry the failed `Response`, so callers can inspect the status.

`discoverAuthorizationAgent` reads `interop:hasAuthorizationAgent` from a WebID profile. `discoverAgentRegistration` sends a HEAD request and reads `rel="registeredAgent"`. `discoverAuthorizationRedirectEndpoint` reads `interop:hasAuthorizationRedirectEndpoint`. `discoverWebPushService` reads the push service and VAPID key.

CID services use `application/cid`. `discoverCidService` fetches the CID document, matches the service type by full IRI or compact name, and returns `serviceEndpoint`. `discoverAccessRequestService` and `discoverAccessGrantService` call it with the LWS service types.

Auxiliary discovery sends `AUXILIARY_DISCOVERY_ACCEPT`: `text/turtle`, then JSON-LD, then a low-quality wildcard. A concrete type is required because a storage root answers a wildcard-only request with the public LWS storage description, which carries no `acl` or `describedby` links. The wildcard keeps non-RDF resources discoverable.

`upContainer` sends a HEAD request and reads the LWS `up` relation. It resolves a relative value against the requested IRI and returns `undefined` when the response has no `up` link, which happens for a storage root, an auxiliary resource, or a server without LWS containment.

`discoverDescriptionResource`, `discoverAccessResource`, and `discoverStorageDescription` read `describedby`, `acl`, and `storageDescription` from a HEAD response.

`discoverLwsStorage` reads the LWS `storage` relation. `fetchLwsStorageDescription` requests `application/lws+cid` and checks the returned content type. `descriptionStorageTypes` and `descriptionHasStorageType` accept a compact alias or a full IRI. `storageRootFromDescription` returns the `StorageRoot` service endpoint, and `lwsStorageRoot` chains storage discovery, description fetch, and root lookup. `lwsStorageRoot` uses the endpoint verbatim, with no URL normalization or trailing-slash changes. `requireLwsStorageRoot` throws when the chain fails. There is no `space:Storage` fallback.

## Link headers

The getters in `link-header.ts` parse one relation each: `registeredAgent` (returns the link `anchor`), `hasRegistrySet`, `describedby`, `acl`, `up`, `storageDescription`, the LWS `storage` relation, and the notification channel relation. `targetDataRegistrationLink` builds the `interop:targetDataRegistration` link header.

## Containers and identifiers

`isAuxiliaryResource` matches `.acr`, `.acl`, and `.meta` IRIs. These are not container members, so `containedIrisJsonLd` filters them out of `ldp:contains` and `lws:contains`. The filter also handles the CSS flat LWS store (`01ad3376` and earlier) that records `lws:contains` for auxiliary resources. `LWS_CONTAINER_LINK` is the `rel="type"` link that makes a POST create a container.

`FlatIdentifierStrategy` mints `{storageRoot}{uuid}`. `create` POSTs to the parent with the UUID as `Slug`, sets the container link for containers, sends `[]` for a container body, and patches the description resource afterwards when the container has a body. `executeCreationPlan` checks that the POST `Location` equals the planned identifier. It does not send an `Idempotency-Key` yet.

`CachingIdentifierStrategyResolver` caches by storage URL and by storage root. It assumes the root and strategy stay stable for the process lifetime. It supports the flat strategy only; selecting a strategy from the storage description is still a TODO. `mintResource`, `createResource`, and `createMintedResource` resolve the strategy through this cache.

## SPARQL updates

`insertPatch` and `deletePatch` wrap N-Triples or N-Quads in `INSERT DATA` or `DELETE DATA`. `applyPatch` targets a description resource, discovered through `describedby` unless the caller passes one, and throws with the response body on failure. `addStatement`, `removeStatement`, and `replaceStatement` build on those helpers.

## LWS auth

The auth helpers implement the LWS token chain:

- `LWS_TOKEN_EXCHANGE_GRANT` is the RFC 8693 token exchange grant, the only grant the server supports.
- `LWS_TOKEN_TYPE_ID_JAG` is the ID-JAG subject token type, the only subject token a storage accepts.
- `LWS_CONFIGURATION_PATH` and `LWS_PROTECTED_RESOURCE_METADATA_PATH` are the metadata paths.
- `SAI_IMPERSONATE_PARAM` names the organization in an admin impersonation request.
- `SAI_ADMIN_IMPERSONATION_SCOPE` selects read-only admin impersonation.

`parseLwsChallenge` reads a `Bearer` challenge into `resourceMetadata`, `asUri`, `realm`, and `error`. It returns `undefined` for a Solid DPoP challenge.

`discoverLwsAuthorizationServer` tries the challenge `resource_metadata` and its `authorization_servers`, then `as_uri`, then the origin's protected resource metadata, then `/.well-known/lws-configuration` on the origin. `fetchLwsAuthorizationServerMetadata` requires `token_endpoint` and falls back to the given input for `issuer`.

`createLwsTokenDpopProof` signs an ES256 DPoP proof for a token endpoint request. DPoP applies only at the first hop, the user's authorization server; a storage exchange is a bearer grant.

`exchangeLwsAccessToken` posts the ID-JAG and `resource` to the token endpoint and returns the access token and lifetime, defaulting to 300 seconds. A failed exchange throws with the status and any response detail.

`createLwsFetch` wraps a fetch and adds an LWS token to storage requests. It caches one token per storage until shortly before expiry. A `401` re-runs discovery and the exchange and retries once. When `tokenSource` returns `undefined` for an `invalid_grant`, the negative result is cached for 30 seconds and the request is retried without `Authorization` so public data still works. A known storage uses a cached token when one exists; otherwise the first request may go out unauthenticated to collect the challenge. URLs outside the known storages go out unauthenticated and use the `realm` from an LWS challenge when one comes back. Requests to service paths such as `/.notifications/` use a token for a known storage on the same origin. Solid DPoP challenges are ignored.

`requestLwsAccessToken` obtains a storage token without a pending request: it sends a HEAD probe, reads the `401` challenge, discovers the server, and exchanges the ID-JAG.

## Notifications

`NotificationChannel` mirrors the shape used by `@solid-notifications/types`, so stored channels stay wire-compatible. `ChannelType` holds the webhook and WebSocket channel IRIs.

`discoverSubscriptionService` reads the topic's storage description, loads it as JSON-LD, and finds the service node whose `notify:channelType` matches. It returns the service features and `undefined` when no service matches.

`subscribeToNotificationChannel` discovers the service and POSTs a compact JSON-LD channel request with `type`, `topic`, and optional `sendTo`. The service endpoint returns plain JSON-LD; the LWS storage profile does not apply to it.

## Tracing

`setSharedTracerProvider` publishes a provider on `globalThis` under `Symbol.for('sai.otel.tracerProvider')`. `sharedTracer` prefers that provider and falls back to `trace.getTracer`. The global handoff exists because CSS loads repo components as ESM, where the API's registry lookup did not reach the provider the CJS preload registered.

`withSpan` starts a span and keeps it active for the whole async body with `context.with`. Do not use `tracer.startActiveSpan` with an async callback: it ends the span when the callback returns its promise, so attributes set while awaiting are lost. `withSpan` records errors, sets the error status, and rethrows.

`setTokenAttributes` records a JWT under `sai.token.<role>.*`: byte length, SHA-256 digest, header fields, claims, audience, and `cnf.jkt`. `subject`, `id-jag`, and `access` name the three credentials in the LWS chain. Raw tokens are recorded only when `OTEL_CAPTURE_RAW_TOKENS` or the runtime config enables it. `setBodyAttribute` records request and response bodies, truncates at 64 KiB, and replaces JWTs with digests unless raw capture is on.

Token and body capture are off by default. `OTEL_CAPTURE_TOKENS`, `OTEL_CAPTURE_RAW_TOKENS`, and `OTEL_CAPTURE_BODIES` enable them for server processes. `configureTokenCapture` sets the same flags at runtime for browser deployments. The SHA-256 helper loads `node:crypto` through `process.getBuiltinModule` so the module stays bundleable for browsers; without it the digest attributes are omitted.

## Dataset helpers

`getOneMatchingQuad` returns the first match in a dataset; `getAllMatchingQuads` returns every match. `asyncIterableToArray` collects an async iterable into an array.

## CSS KV store

`cssKv` builds the Community Solid Server key-value keys for account data, WebID links (by id and by WebID), owners, pods (by id and base URL), passwords (by id and email), and cookies.

## Known gaps

- `executeCreationPlan` does not send an `Idempotency-Key`; a duplicate UUID fails instead of counting as a retry.
- `CachingIdentifierStrategyResolver` supports the flat strategy only and does not select the strategy advertised by the storage description.
- The LWS v1 context fixes are local and still need an upstream change.
- The notification subscription request still needs an `Accept` audit.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
