# LWS auth

[![CI](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml/badge.svg)](https://github.com/janeirodigital/sai-js/actions/workflows/ci.yml)
[![Matrix chat](https://badges.gitter.im/gitterHQ/gitter.png)](https://app.gitter.im/#/room/#solid_specification:gitter.im)
[![MIT license](https://img.shields.io/github/license/janeirodigital/sai-js)](https://github.com/janeirodigital/sai-js/blob/main/LICENSE)

Client-side LWS authorization: a DPoP-bound authentication credential becomes an ID-JAG for one resource authorization server, then a storage access token. The package runs in browsers and Node, keeps the DPoP private key non-extractable, and never sends the authentication credential to a storage. See `openwiki/architecture/lws-auth.md` for the flow.

## Token chain

The client uses three credentials:

1. The user's authentication credential, a DPoP-bound access token, ID token, or self-issued JWT from the user's authorization server (UAS).
2. An Identity Assertion JWT Authorization Grant (ID-JAG) for one resource authorization server (RAS), minted by the UAS from the credential and bound to that server through `aud`.
3. A bearer access token for one storage, minted by the RAS from the ID-JAG.

`TOKEN_EXCHANGE_GRANT` is the RFC 8693 token exchange grant type, the only grant LWS uses. `ID_JAG_TOKEN_TYPE`, `ID_TOKEN_TYPE`, and `ACCESS_TOKEN_TYPE` name the token types. An ID-JAG response carries `token_type: n_a` because the grant is not an OAuth access token; the exchange recognizes that type explicitly.

`requestIdJag` performs step 2. It sends the subject token, its type, the requested `audience`, and the optional `resource`, `scope`, `access` claim, and extra parameters to the UAS token endpoint. The UAS derives the access claim from the user's grants, so a client no longer builds the claim for the normal storage flow. `resource` and `scope` are request fields, never claims, and the UAS does not copy them into the ID-JAG.

An access claim is compact JSON-LD for one storage. It carries no `resource` claim; its ODRL target binds the grant to that storage. `extraParameters` are request fields for protocol extensions and never become token claims.

`requestAccessToken` performs step 3. It trades the ID-JAG for a bearer access token at the RAS and returns the token and lifetime, defaulting to 300 seconds. The storage exchange has no DPoP proof: the ID-JAG is audience-constrained, and the issued token is bound to the storage through `resource`.

The token endpoint is never guessed. The fetch wrappers resolve the UAS endpoint through `/.well-known/lws-configuration` before calling `requestIdJag`, and the RAS endpoint comes from the storage's discovery metadata. The LWS profile requires a server to advertise its token endpoint, so a missing document is an error.

## Credentials

`LwsCredential` describes the user's authentication credential. It carries the issuer of the UAS, the client identifier, the DPoP key pair the subject token is bound to, the optional `subject_token_type`, and `getSubjectToken(audience?)`.

`createSelfIssuedCredential` mints a short-lived `at+jwt` for the SAI test stack and server-side sessions. The token claims include `iss`, `sub`, `client_id`, `aud`, `cnf.jkt`, `iat`, `exp`, and `jti`. The audience defaults to the issuer, the lifetime defaults to 300 seconds, and the DPoP thumbprint is computed once and reused. Signing is delegated to the caller, so the package does not manage server keys.

`createBrowserCredential` uses the access token of the browser's own Solid-OIDC session as the subject token. The token already carries `cnf.jkt` and, in LWS deployments, an `aud` that includes the UAS. The browser sends it as an `access_token` subject token, and the UAS checks the `cnf` claim against the DPoP proof. A leaked token cannot be exchanged without the session's non-extractable key pair. An unbound ID token would be exchangeable by anyone who obtained it, because a regular ID token only has the client as audience.

## DPoP

`createDpopKeyPair` generates an ECDSA P-256 pair. The private key is non-extractable by default, so it can sign but cannot leave WebCrypto. The public key stays exportable either way.

`dpopThumbprint` returns the RFC 7638 JWK thumbprint, the `cnf.jkt` value a DPoP-bound token is bound to. It hashes the canonical `crv`, `kty`, `x`, and `y` members with SHA-256.

`createDpopProof` signs one proof. The header carries `typ: dpop+jwt`, `alg: ES256`, and only the public JWK parameters. The claims carry `jti`, `htm` in upper case, `htu` without query or fragment, and `iat` in seconds. When an access token is present, `ath` holds its SHA-256. A server nonce is included when provided. The server derives the thumbprint from the header key, so it never trusts a query parameter. `dpopHtu` computes the normalized request URL.

## JWT decoding

`decodeJwt` decodes a JWS compact serialization without verifying the signature. Use it for caching and tracing only. Authorization decisions belong to the authorization server. `jwtExpiresAt` returns the `exp` claim in milliseconds and `undefined` for an opaque or malformed token.

## Fetch wrappers

`createLwsAuthFetch` wraps a fetch with the full two-step chain. For each storage it discovers the RAS metadata, mints or reuses an ID-JAG for that RAS, exchanges the ID-JAG for a storage access token, and delegates the request to `createLwsFetch` from `@janeirodigital/interop-utils`. `createLwsFetch` caches access tokens per storage, and the credential itself is never sent to a storage.

The wrapper caches ID-JAGs by audience, storage, and impersonation UAS. The cache key includes the storage because one access claim binds the grant to one storage. It shares an in-flight request, and it refreshes a grant 30 seconds before expiry by default.

`impersonation` adds the C2 chain. The client first requests an ID-JAG for the impersonation UAS, then uses that UAS's re-issued ID-JAG for the storage. The intermediate UAS rewrites the claim to the visible actor and hides the caller.

`accessClaim` resolves the ODRL claim for a storage and RAS. It is optional; the ID-JAG cache key includes the storage in every case.

A storage `invalid_grant` means the agent has no token for that storage. `createLwsAuthFetch` returns `undefined` to `createLwsFetch`, which retries the request without `Authorization` so public data still works. The wrapper rethrows other errors.

`createIdJagFetch` authenticates `.sai` requests with an ID-JAG instead of the DPoP credential. The credential is only presented to the UAS in the token exchange; the `.sai` request carries the audience-constrained grant as a plain bearer token. These grants are identity-only: no `resource` and no access claim. The audience can be fixed or derived from the request URL. One grant is cached per audience. A `401` discards the cached grant, mints a fresh one, and retries once with the cloned body.

`createBrowserLwsFetch` creates the browser credential from a session and calls `createLwsAuthFetch`. Do not use the session's own fetch for storages: the session access token is meant for its UAS and is the first leg's subject token, while storages accept the LWS token the chain derives.

## Browser session

`createBrowserSession` runs the Solid-OIDC authorization code flow with PKCE through `oauth4webapi`. It owns one non-extractable DPoP key pair for the whole session: the authorization code token request, `.sai` requests, and the ID-JAG exchange all use it.

`login` normalizes the issuer, discovers its metadata, and builds the authorization URL with `state`, `nonce`, PKCE S256, and `dpop_jkt` when DPoP is enabled. It stores the pending flow, including the key pair, so the flow survives the redirect. A missing authorization endpoint is an error.

`handleRedirect` validates the state, exchanges the code, requires an ID token and the expected nonce, and takes the WebID from the ID token claims or the access token claims. It stores the session and clears the pending flow.

`accessToken` returns the stored access token and refreshes it when it is within the renewal margin, 30 seconds by default. It throws when there is no session or no refresh token. `restore` loads the stored session, refreshes it when needed, and clears it when the refresh fails, returning `undefined` in that case.

The session's `fetch` sends a DPoP proof and a `DPoP` authorization scheme for each request, or a bearer token when `dpop` is off. On a `401` with a refresh token it refreshes, then retries once with the cloned body. The caller's active span is captured before the first await, so HTTP spans nest under it.

`dpop` defaults to `true`. Set it to `false` only while DPoP is rolled out one credential at a time; the LWS chain keeps its own DPoP binding either way. The default scope is `openid webid`, plus `offline_access` when the server supports it.

`logout` clears the session and any pending flow.

## Stores

`KeyValueStore` is the async key/value store used for the pending flow and the session across the full-page redirect. `memoryStore` keeps values in memory and loses them on reload. `indexedDbStore` is the browser default: IndexedDB structured clone persists a non-extractable `CryptoKey`, so the key survives a reload without exposing its private half. Its defaults are database `sai-lws-auth` and object store `key-value`.

## Tracing

`requestIdJag` and `requestAccessToken` emit spans `sai.lws.request-id-jag` and `sai.lws.exchange-access-token`. The spans carry the grant type, token types, audience, resource, client authentication method, request and response bodies, and token attributes for the `subject`, `id-jag`, and `access` credentials. Token and body capture respect the `OTEL_CAPTURE_*` settings in `@janeirodigital/interop-utils`.

`oauth4webapi` awaits before it calls fetch, which loses the active OpenTelemetry span under the repo's context manager. The token exchange captures the span and re-enters it synchronously around the fetch, so the HTTP span and its `traceparent` nest under the token span. The session fetch does the same for resource requests.

## Funding

This project is funded through the [NGI Zero Entrust Fund](https://nlnet.nl/entrust), a fund established by [NLnet](https://nlnet.nl) with financial support from the European Commission's [Next Generation Internet](https://ngi.eu) program. Learn more at the [NLnet project page](https://nlnet.nl/project/SolidInterop3).

[<img src="https://nlnet.nl/logo/banner.png" alt="NLnet foundation logo" width="20%" />](https://nlnet.nl)

[<img src="https://nlnet.nl/image/logos/NGI0Entrust_tag.svg" alt="NGI Zero Entrust Logo" width="20%" />](https://nlnet.nl/entrust)
