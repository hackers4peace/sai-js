import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import {
  createLwsFetch,
  discoverLwsAuthorizationServerMetadata,
  fetchLwsAuthorizationServerMetadata,
} from '@janeirodigital/interop-utils'

import type { LwsCredential } from './credential.ts'
import { jwtExpiresAt } from './jwt.ts'
import type { TokenEndpoint } from './tokens.ts'
import { ID_JAG_TOKEN_TYPE, requestAccessToken, requestIdJag } from './tokens.ts'

export interface LwsImpersonationOptions {
  uas: string
  tokenEndpoint?: string
}

export interface LwsAuthFetchOptions {
  credential: LwsCredential
  impersonation?: LwsImpersonationOptions
  accessClaim?: (storage: string, authorizationServer: string) => Promise<unknown> | unknown
  storages?: Iterable<string>
  fetch?: WhatwgFetch
  tokenFetch?: WhatwgFetch
  renewalMargin?: number
  now?: () => number
}

interface CachedGrant {
  token: string
  expiresAt: number
}

function withBearer(request: Request, token: string): Request {
  const headers = new Headers(request.headers)
  headers.set('authorization', `Bearer ${token}`)
  return new Request(request, { headers })
}

function isInvalidGrant(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { error?: unknown }).error === 'invalid_grant'
  )
}

function createTokenEndpointResolver(baseFetch: WhatwgFetch): (uas: string) => Promise<string> {
  const endpoints = new Map<string, string>()
  return async (uas: string): Promise<string> => {
    const cached = endpoints.get(uas)
    if (cached) {
      return cached
    }
    const metadata = await fetchLwsAuthorizationServerMetadata(uas, baseFetch)
    if (!metadata) {
      throw new Error(`cannot discover the token endpoint of ${uas}`)
    }
    endpoints.set(uas, metadata.tokenEndpoint)
    return metadata.tokenEndpoint
  }
}

export function createLwsAuthFetch(options: LwsAuthFetchOptions): WhatwgFetch {
  const { credential } = options
  const baseFetch = options.fetch ?? fetch
  const tokenFetch = options.tokenFetch ?? baseFetch
  const now = options.now ?? (() => Date.now())
  const renewalMargin = options.renewalMargin ?? 30_000
  const uasTokenEndpoint = createTokenEndpointResolver(baseFetch)

  const grants = new Map<string, CachedGrant>()
  const pendingGrants = new Map<string, Promise<string>>()

  async function idJag(audience: string, storage: string): Promise<string> {
    const key = `${audience}\n${storage}\n${options.impersonation?.uas ?? ''}`
    const cached = grants.get(key)
    if (cached && cached.expiresAt > now() + renewalMargin) {
      return cached.token
    }

    const inFlight = pendingGrants.get(key)
    if (inFlight) {
      return inFlight
    }

    const promise = (async (): Promise<string> => {
      const firstAudience = options.impersonation?.uas ?? audience
      let token = await requestIdJag({
        uas: credential.issuer,
        tokenEndpoint: await uasTokenEndpoint(credential.issuer),
        audience: firstAudience,
        resource: storage,
        subjectToken: await credential.getSubjectToken(),
        subjectTokenType: credential.subjectTokenType,
        clientId: credential.clientId,
        dpopKeyPair: credential.dpopKeyPair,
        accessClaim: await options.accessClaim?.(storage, audience),
        fetch: tokenFetch,
      })

      if (options.impersonation) {
        token = await requestIdJag({
          uas: options.impersonation.uas,
          tokenEndpoint:
            options.impersonation.tokenEndpoint ??
            (await uasTokenEndpoint(options.impersonation.uas)),
          audience,
          resource: storage,
          subjectToken: token,
          subjectTokenType: ID_JAG_TOKEN_TYPE,
          clientId: credential.clientId,
          dpopKeyPair: credential.dpopKeyPair,
          fetch: tokenFetch,
        })
      }

      grants.set(key, {
        token,
        expiresAt: jwtExpiresAt(token) ?? now() + 300_000,
      })
      return token
    })()
    pendingGrants.set(key, promise)
    try {
      return await promise
    } finally {
      pendingGrants.delete(key)
    }
  }

  return createLwsFetch({
    storages: options.storages,
    fetch: baseFetch,
    tokenSource: async (
      storage: string,
      challenge
    ): Promise<{ accessToken: string; expiresIn: number } | undefined> => {
      const metadata = await discoverLwsAuthorizationServerMetadata(storage, baseFetch, challenge)
      const ras: TokenEndpoint = { issuer: metadata.issuer, tokenEndpoint: metadata.tokenEndpoint }
      try {
        return await requestAccessToken({
          ras,
          idJag: await idJag(ras.issuer, storage),
          resource: storage,
          clientId: credential.clientId,
          fetch: tokenFetch,
        })
      } catch (error: unknown) {
        if (isInvalidGrant(error)) {
          return undefined
        }
        throw error
      }
    },
  })
}

export interface IdJagFetchOptions {
  credential: LwsCredential
  audience: string | ((requestUrl: string) => string)
  fetch?: WhatwgFetch
  tokenFetch?: WhatwgFetch
  renewalMargin?: number
  now?: () => number
}

export function createIdJagFetch(options: IdJagFetchOptions): WhatwgFetch {
  const { credential } = options
  const baseFetch = options.fetch ?? globalThis.fetch
  const tokenFetch = options.tokenFetch ?? baseFetch
  const now = options.now ?? (() => Date.now())
  const renewalMargin = options.renewalMargin ?? 30_000
  const uasTokenEndpoint = createTokenEndpointResolver(baseFetch)
  const resolveAudience: (requestUrl: string) => string =
    typeof options.audience === 'string' ? () => String(options.audience) : options.audience

  const grants = new Map<string, CachedGrant>()
  const pending = new Map<string, Promise<string>>()

  async function idJag(audience: string): Promise<string> {
    const cached = grants.get(audience)
    if (cached && cached.expiresAt > now() + renewalMargin) {
      return cached.token
    }

    const inFlight = pending.get(audience)
    if (inFlight) {
      return inFlight
    }

    const promise = (async (): Promise<string> => {
      const token = await requestIdJag({
        uas: credential.issuer,
        tokenEndpoint: await uasTokenEndpoint(credential.issuer),
        audience,
        subjectToken: await credential.getSubjectToken(),
        subjectTokenType: credential.subjectTokenType,
        clientId: credential.clientId,
        dpopKeyPair: credential.dpopKeyPair,
        fetch: tokenFetch,
      })
      grants.set(audience, {
        token,
        expiresAt: jwtExpiresAt(token) ?? now() + 300_000,
      })
      return token
    })()
    pending.set(audience, promise)
    try {
      return await promise
    } finally {
      pending.delete(audience)
    }
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init)
    const retry = request.clone()
    const audience = resolveAudience(request.url)

    const token = await idJag(audience)
    const response = await baseFetch(withBearer(request, token))
    if (response.status !== 401) {
      return response
    }

    grants.delete(audience)
    pending.delete(audience)
    const fresh = await idJag(audience)
    return baseFetch(withBearer(retry, fresh))
  }
}
