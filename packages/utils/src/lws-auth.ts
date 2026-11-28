import { SignJWT, exportJWK } from 'jose'
import type { GenerateKeyPairResult } from 'jose'

import { withSpan } from './tracing/shared.ts'
import { setBodyAttribute, setTokenAttributes } from './tracing/tokens.ts'
import type { WhatwgFetch } from './whatwg-fetch.ts'

export const LWS_TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange'

export const LWS_TOKEN_TYPE_ID_JAG = 'urn:ietf:params:oauth:token-type:id-jag'

export const LWS_CONFIGURATION_PATH = '/.well-known/lws-configuration'

export const SAI_IMPERSONATE_PARAM = 'impersonate'

export const SAI_ADMIN_IMPERSONATION_SCOPE = 'urn:sai:params:oauth:scope:admin-impersonation:read'

export const LWS_PROTECTED_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource'

export interface LwsAuthorizationServer {
  issuer: string
  tokenEndpoint: string
  jwksUri?: string
}

export interface LwsChallenge {
  resourceMetadata?: string
  asUri?: string
  realm?: string
  error?: string
}

const AUTH_PARAM = /([a-zA-Z0-9_~!#$%&'*+.^`|@-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g

function withBearer(request: Request, token: string): Request {
  const headers = new Headers(request.headers)
  headers.set('authorization', `Bearer ${token}`)
  return new Request(request, { headers })
}

function trimTrailingSlash(iri: string): string {
  return iri.endsWith('/') ? iri.slice(0, -1) : iri
}

function normalizeStorage(iri: string): string {
  return iri.endsWith('/') ? iri : `${iri}/`
}

function isServicePath(url: string): boolean {
  try {
    return new URL(url).pathname.startsWith('/.notifications/')
  } catch {
    return false
  }
}

export function parseLwsChallenge(header: string | null | undefined): LwsChallenge | undefined {
  if (!header) {
    return undefined
  }
  const bearer = /(?:^|,)\s*Bearer\s+(.*)$/is.exec(header)
  if (!bearer) {
    return undefined
  }
  const params: Record<string, string> = {}
  AUTH_PARAM.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = AUTH_PARAM.exec(bearer[1])) !== null) {
    params[match[1].toLowerCase()] = match[2] ?? match[3]
  }
  const challenge: LwsChallenge = {}
  if (params.resource_metadata) {
    challenge.resourceMetadata = params.resource_metadata
  }
  if (params.as_uri) {
    challenge.asUri = params.as_uri
  }
  if (params.realm) {
    challenge.realm = params.realm
  }
  if (params.error) {
    challenge.error = params.error
  }
  return Object.keys(challenge).length > 0 ? challenge : undefined
}

async function protectedResourceAuthorizationServer(
  metadataIri: string,
  fetch: WhatwgFetch
): Promise<string | undefined> {
  try {
    const response = await fetch(metadataIri, { headers: { accept: 'application/json' } })
    if (!response.ok) {
      return undefined
    }
    const document = (await response.json()) as Record<string, unknown>
    const servers = document.authorization_servers
    const first = Array.isArray(servers) ? servers[0] : servers
    if (typeof first === 'string') {
      return first
    }
    if (first && typeof first === 'object' && typeof (first as { id?: unknown }).id === 'string') {
      return (first as { id: string }).id
    }
  } catch {
    return undefined
  }
  return undefined
}

export async function discoverLwsAuthorizationServer(
  storage: string,
  fetch: WhatwgFetch,
  challenge?: LwsChallenge
): Promise<string> {
  if (challenge?.resourceMetadata) {
    const asUri = await protectedResourceAuthorizationServer(challenge.resourceMetadata, fetch)
    if (asUri) {
      return asUri
    }
  }
  if (challenge?.asUri) {
    return challenge.asUri
  }

  const origin = new URL(storage).origin
  const asUri = await protectedResourceAuthorizationServer(
    `${origin}${LWS_PROTECTED_RESOURCE_METADATA_PATH}`,
    fetch
  )
  if (asUri) {
    return asUri
  }

  const configuration = await fetchLwsAuthorizationServerMetadata(origin, fetch)
  if (configuration) {
    return configuration.issuer
  }
  throw new Error(`cannot discover the LWS authorization server of ${storage}`)
}

export async function fetchLwsAuthorizationServerMetadata(
  authorizationServer: string,
  fetch: WhatwgFetch
): Promise<LwsAuthorizationServer | undefined> {
  const iri = `${trimTrailingSlash(authorizationServer)}${LWS_CONFIGURATION_PATH}`
  try {
    const response = await fetch(iri, { headers: { accept: 'application/json' } })
    if (!response.ok) {
      return undefined
    }
    const document = (await response.json()) as Record<string, unknown>
    if (typeof document.token_endpoint !== 'string') {
      return undefined
    }
    return {
      issuer: typeof document.issuer === 'string' ? document.issuer : authorizationServer,
      tokenEndpoint: document.token_endpoint,
      ...(typeof document.jwks_uri === 'string' ? { jwksUri: document.jwks_uri } : {}),
    }
  } catch {
    return undefined
  }
}

export async function discoverLwsAuthorizationServerMetadata(
  storage: string,
  fetch: WhatwgFetch,
  challenge?: LwsChallenge
): Promise<LwsAuthorizationServer> {
  const asUri = await discoverLwsAuthorizationServer(storage, fetch, challenge)
  const metadata = await fetchLwsAuthorizationServerMetadata(asUri, fetch)
  if (!metadata) {
    throw new Error(`cannot fetch the LWS authorization server metadata of ${asUri}`)
  }
  return metadata
}

export async function createLwsTokenDpopProof(
  tokenEndpoint: string,
  dpopKeyPair: GenerateKeyPairResult
): Promise<string> {
  const publicJwk = await exportJWK(dpopKeyPair.publicKey)
  return new SignJWT({ htm: 'POST', htu: tokenEndpoint })
    .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk: publicJwk })
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .sign(dpopKeyPair.privateKey)
}

export interface LwsTokenExchangeOptions {
  authorizationServer: LwsAuthorizationServer
  resource: string
  subjectToken: string
  fetch: WhatwgFetch
}

export interface LwsAccessToken {
  accessToken: string
  expiresIn: number
}

export async function exchangeLwsAccessToken(
  options: LwsTokenExchangeOptions
): Promise<LwsAccessToken> {
  const { authorizationServer, resource, subjectToken, fetch } = options
  const body = new URLSearchParams({
    grant_type: LWS_TOKEN_EXCHANGE_GRANT,
    subject_token_type: LWS_TOKEN_TYPE_ID_JAG,
    subject_token: subjectToken,
    resource,
  })

  return withSpan(
    'sai-lws',
    'sai.lws.exchange-access-token',
    async (span): Promise<LwsAccessToken> => {
      span.setAttributes({
        'sai.lws.grant_type': LWS_TOKEN_EXCHANGE_GRANT,
        'sai.lws.subject_token_type': LWS_TOKEN_TYPE_ID_JAG,
        'sai.lws.resource': resource,
        'sai.lws.audience': authorizationServer.issuer,
        'sai.lws.client_auth_method': 'none',
      })
      setTokenAttributes(span, 'id-jag', subjectToken)
      setBodyAttribute(span, 'sai.lws.request.body', body.toString())

      const response = await fetch(authorizationServer.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        span.setAttribute('sai.lws.error', String(response.status))
        throw new Error(
          `LWS token exchange failed for ${resource}: ${response.status}${detail ? ` ${detail}` : ''}`
        )
      }
      const document = (await response.json()) as Record<string, unknown>
      if (typeof document.access_token !== 'string') {
        throw new Error(`LWS token exchange for ${resource} returned no access_token`)
      }
      setTokenAttributes(span, 'access', document.access_token)
      setBodyAttribute(span, 'sai.lws.response.body', JSON.stringify(document))
      return {
        accessToken: document.access_token,
        expiresIn: typeof document.expires_in === 'number' ? document.expires_in : 300,
      }
    }
  )
}

export interface LwsFetchOptions {
  subjectToken?: () => Promise<string>
  tokenSource?: (storage: string, challenge?: LwsChallenge) => Promise<LwsAccessToken | undefined>
  storages?: Iterable<string>
  fetch?: WhatwgFetch
  renewalMargin?: number
}

interface CachedToken {
  accessToken: string
  expiresAt: number
}

export interface LwsAccessTokenRequestOptions {
  resource: string
  subjectToken: () => Promise<string>
  fetch?: WhatwgFetch
}

export async function requestLwsAccessToken(
  options: LwsAccessTokenRequestOptions
): Promise<LwsAccessToken> {
  const baseFetch = options.fetch ?? fetch
  const probe = await baseFetch(options.resource, {
    method: 'HEAD',
    headers: { accept: 'application/ld+json' },
  })
  const challenge = parseLwsChallenge(probe.headers.get('www-authenticate'))
  const authorizationServer = await discoverLwsAuthorizationServerMetadata(
    options.resource,
    baseFetch,
    challenge
  )
  return exchangeLwsAccessToken({
    authorizationServer,
    resource: options.resource,
    subjectToken: await options.subjectToken(),
    fetch: baseFetch,
  })
}

export function createLwsFetch(options: LwsFetchOptions): WhatwgFetch {
  if (!options.tokenSource && !options.subjectToken) {
    throw new Error('createLwsFetch needs a subjectToken or a tokenSource')
  }
  const baseFetch = options.fetch ?? fetch
  const renewalMargin = options.renewalMargin ?? 30_000
  const storages = new Set<string>(
    [...(options.storages ?? [])].map((storage) => normalizeStorage(storage))
  )
  const tokens = new Map<string, CachedToken>()
  const servers = new Map<string, LwsAuthorizationServer>()
  const pending = new Map<string, Promise<string | undefined>>()
  const noToken = new Map<string, number>()
  const noTokenTtl = 30_000

  function findStorage(url: string): string | undefined {
    let match: string | undefined
    for (const storage of storages) {
      if (url.startsWith(storage) && (!match || storage.length > match.length)) {
        match = storage
      }
    }
    return match
  }

  function findServiceStorage(url: string): string | undefined {
    let origin: string
    try {
      origin = new URL(url).origin
    } catch {
      return undefined
    }
    for (const storage of storages) {
      try {
        if (new URL(storage).origin === origin) {
          return storage
        }
      } catch {
        continue
      }
    }
    return undefined
  }

  async function resolveServer(storage: string, challenge?: LwsChallenge) {
    const cached = servers.get(storage)
    if (cached && !challenge?.resourceMetadata && !challenge?.asUri) {
      return cached
    }
    const metadata = await discoverLwsAuthorizationServerMetadata(storage, baseFetch, challenge)
    servers.set(storage, metadata)
    return metadata
  }

  async function exchange(storage: string, challenge?: LwsChallenge): Promise<string | undefined> {
    const inFlight = pending.get(storage)
    if (inFlight) {
      return inFlight
    }
    const promise = (async (): Promise<string | undefined> => {
      const token = options.tokenSource
        ? await options.tokenSource(storage, challenge)
        : await exchangeLwsAccessToken({
            authorizationServer: await resolveServer(storage, challenge),
            resource: storage,
            subjectToken: await options.subjectToken!(),
            fetch: baseFetch,
          })
      if (!token) {
        noToken.set(storage, Date.now() + noTokenTtl)
        tokens.delete(storage)
        if (!storages.has(storage)) {
          storages.add(storage)
        }
        return undefined
      }
      noToken.delete(storage)
      tokens.set(storage, {
        accessToken: token.accessToken,
        expiresAt: Date.now() + Math.max(30_000, token.expiresIn * 1000 - renewalMargin),
      })
      if (!storages.has(storage)) {
        storages.add(storage)
      }
      return token.accessToken
    })()
    pending.set(storage, promise)
    try {
      return await promise
    } finally {
      pending.delete(storage)
    }
  }

  function denied(storage: string): boolean {
    const until = noToken.get(storage)
    if (until === undefined) {
      return false
    }
    if (until > Date.now()) {
      return true
    }
    noToken.delete(storage)
    return false
  }

  async function accessToken(
    storage: string,
    challenge?: LwsChallenge
  ): Promise<string | undefined> {
    const cached = tokens.get(storage)
    if (cached && cached.expiresAt > Date.now() && !challenge) {
      return cached.accessToken
    }
    if (denied(storage)) {
      return undefined
    }
    if (!challenge && !servers.has(storage)) {
      return undefined
    }
    return exchange(storage, challenge)
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init)
    const retryable = request.clone()
    const url = request.url
    const known = findStorage(url)
    if (!known) {
      const serviceStorage = isServicePath(url) ? findServiceStorage(url) : undefined
      const serviceToken = serviceStorage ? await accessToken(serviceStorage) : undefined
      const response = await baseFetch(serviceToken ? withBearer(request, serviceToken) : request)
      if (response.status !== 401) {
        return response
      }
      const challenge = parseLwsChallenge(response.headers.get('www-authenticate'))
      if (!challenge?.realm && !challenge?.asUri && !challenge?.resourceMetadata) {
        return response
      }
      const storage = serviceStorage ?? normalizeStorage(challenge.realm ?? new URL(url).origin)
      if (serviceToken === undefined && denied(storage)) {
        return response
      }
      const token = await accessToken(storage, challenge)
      return baseFetch(token ? withBearer(retryable, token) : retryable)
    }

    const token = await accessToken(known)
    const response = await baseFetch(token ? withBearer(request, token) : request)
    if (response.status !== 401) {
      return response
    }
    const challenge = parseLwsChallenge(response.headers.get('www-authenticate'))
    if (!challenge?.realm && !challenge?.asUri && !challenge?.resourceMetadata) {
      return response
    }
    const storage = challenge.realm ? normalizeStorage(challenge.realm) : known
    if (denied(storage)) {
      return response
    }
    const renewed = await exchange(storage, challenge)
    return baseFetch(renewed ? withBearer(retryable, renewed) : retryable)
  }
}
