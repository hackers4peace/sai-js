import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import { context, trace } from '@opentelemetry/api'
import type {
  AuthorizationServer,
  Client,
  DPoPHandle,
  TokenEndpointRequestOptions,
  TokenEndpointResponse,
} from 'oauth4webapi'
import {
  DPoP,
  None,
  authorizationCodeGrantRequest,
  calculatePKCECodeChallenge,
  customFetch,
  discoveryRequest,
  generateRandomCodeVerifier,
  generateRandomNonce,
  generateRandomState,
  getValidatedIdTokenClaims,
  processAuthorizationCodeResponse,
  processDiscoveryResponse,
  processRefreshTokenResponse,
  refreshTokenGrantRequest,
  validateAuthResponse,
} from 'oauth4webapi'

import { createDpopKeyPair, createDpopProof } from './dpop.ts'
import { decodeJwt, jwtExpiresAt } from './jwt.ts'
import type { KeyValueStore } from './store.ts'

const PENDING_KEY = 'lws-auth:pending'
const SESSION_KEY = 'lws-auth:session'
const DEFAULT_SCOPE = ['openid', 'webid']
const DEFAULT_RENEWAL_MARGIN = 30_000

export interface BrowserSessionOptions {
  issuer: string
  clientId: string
  redirectUrl: string
  store: KeyValueStore
  dpop?: boolean
  fetch?: WhatwgFetch
  scope?: Array<string>
  now?: () => number
  renewalMargin?: number
}

export interface BrowserSessionInfo {
  issuer: string
  clientId: string
  webId: string
}

export interface BrowserSession {
  readonly issuer: string
  readonly clientId: string
  readonly webId: string | undefined
  readonly dpopKeyPair: CryptoKeyPair | undefined
  readonly dpop: boolean
  readonly isLoggedIn: boolean
  accessToken(): Promise<string>
  login(issuer?: string): Promise<string>
  handleRedirect(url: string): Promise<BrowserSessionInfo>
  restore(): Promise<BrowserSessionInfo | undefined>
  fetch: WhatwgFetch
  logout(): Promise<void>
}

interface PendingFlow {
  issuer: string
  clientId: string
  redirectUrl: string
  state: string
  codeVerifier: string
  nonce: string
  keyPair: CryptoKeyPair
}

interface StoredSession {
  issuer: string
  clientId: string
  webId: string
  keyPair: CryptoKeyPair
  accessToken: string
  refreshToken?: string
  expiresAt: number
}

function normalizeIssuer(issuer: string): string {
  const url = new URL(issuer)
  url.search = ''
  url.hash = ''
  return url.href.endsWith('/') ? url.href : `${url.href}/`
}

function sessionInfo(session: StoredSession): BrowserSessionInfo {
  return { issuer: session.issuer, clientId: session.clientId, webId: session.webId }
}

export function createBrowserSession(options: BrowserSessionOptions): BrowserSession {
  const baseFetch = options.fetch ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const dpop = options.dpop ?? true
  const renewalMargin = options.renewalMargin ?? DEFAULT_RENEWAL_MARGIN
  const defaultIssuer = normalizeIssuer(options.issuer)
  const clientId = options.clientId

  const metadata = new Map<string, AuthorizationServer>()
  let current: StoredSession | undefined
  let pending: PendingFlow | undefined
  let loading: Promise<StoredSession | undefined> | undefined

  function client(): Client {
    return { client_id: clientId }
  }

  function dpopHandle(keyPair: CryptoKeyPair): DPoPHandle {
    const dpopClient: Client = { client_id: clientId }
    return DPoP(dpopClient, keyPair)
  }

  function dpopRequest(keyPair: CryptoKeyPair): TokenEndpointRequestOptions | undefined {
    if (!dpop) {
      return undefined
    }
    return { DPoP: dpopHandle(keyPair) }
  }

  async function discover(issuer: string): Promise<AuthorizationServer> {
    const cached = metadata.get(issuer)
    if (cached) {
      return cached
    }
    const response = await discoveryRequest(new URL(issuer), {
      [customFetch]: baseFetch,
    })
    const server = await processDiscoveryResponse(new URL(issuer), response)
    metadata.set(issuer, server)
    return server
  }

  function scopeOf(server: AuthorizationServer): string {
    if (options.scope) {
      return options.scope.join(' ')
    }
    const scope = [...DEFAULT_SCOPE]
    if (server.scopes_supported?.includes('offline_access')) {
      scope.push('offline_access')
    }
    return scope.join(' ')
  }

  function expiresAt(tokens: TokenEndpointResponse): number {
    if (typeof tokens.expires_in === 'number') {
      return now() + tokens.expires_in * 1000
    }
    return jwtExpiresAt(tokens.access_token) ?? now() + 300_000
  }

  async function persist(session: StoredSession | undefined): Promise<void> {
    current = session
    if (session) {
      await options.store.set(SESSION_KEY, session)
    } else {
      await options.store.delete(SESSION_KEY)
    }
  }

  async function load(): Promise<StoredSession | undefined> {
    if (current) {
      return current
    }
    loading ??= options.store.get<StoredSession>(SESSION_KEY).then((stored) => {
      current = stored
      loading = undefined
      return stored
    })
    return loading
  }

  async function refresh(session: StoredSession): Promise<StoredSession> {
    if (!session.refreshToken) {
      throw new Error('the session has no refresh token')
    }
    const server = await discover(session.issuer)
    const response = await refreshTokenGrantRequest(
      server,
      client(),
      None(),
      session.refreshToken,
      dpopRequest(session.keyPair)
    )
    const tokens = await processRefreshTokenResponse(server, client(), response)
    const updated: StoredSession = {
      ...session,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? session.refreshToken,
      expiresAt: expiresAt(tokens),
    }
    await persist(updated)
    return updated
  }

  async function accessToken(): Promise<string> {
    const session = await load()
    if (!session) {
      throw new Error('not signed in: there is no session access token')
    }
    if (session.expiresAt - renewalMargin > now()) {
      return session.accessToken
    }
    return (await refresh(session)).accessToken
  }

  async function login(issuer = defaultIssuer): Promise<string> {
    const issuerId = normalizeIssuer(issuer)
    const server = await discover(issuerId)
    if (!server.authorization_endpoint) {
      throw new Error(`${issuerId} does not advertise an authorization endpoint`)
    }

    const keyPair = await createDpopKeyPair(false)
    const codeVerifier = generateRandomCodeVerifier()
    const state = generateRandomState()
    const nonce = generateRandomNonce()

    const url = new URL(server.authorization_endpoint)
    url.searchParams.set('client_id', clientId)
    url.searchParams.set('redirect_uri', options.redirectUrl)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', scopeOf(server))
    url.searchParams.set('state', state)
    url.searchParams.set('nonce', nonce)
    url.searchParams.set('code_challenge', await calculatePKCECodeChallenge(codeVerifier))
    url.searchParams.set('code_challenge_method', 'S256')
    if (dpop) {
      url.searchParams.set('dpop_jkt', await dpopHandle(keyPair).calculateThumbprint())
    }

    const flow: PendingFlow = {
      issuer: issuerId,
      clientId,
      redirectUrl: options.redirectUrl,
      state,
      codeVerifier,
      nonce,
      keyPair,
    }
    pending = flow
    await options.store.set(PENDING_KEY, flow)
    return url.href
  }

  async function handleRedirect(url: string): Promise<BrowserSessionInfo> {
    const flow = pending ?? (await options.store.get<PendingFlow>(PENDING_KEY))
    if (!flow) {
      throw new Error('there is no pending authorization code flow')
    }
    const server = await discover(flow.issuer)
    const flowClient: Client = { client_id: flow.clientId }

    const parameters = validateAuthResponse(server, flowClient, new URL(url), flow.state)
    const response = await authorizationCodeGrantRequest(
      server,
      flowClient,
      None(),
      parameters,
      flow.redirectUrl,
      flow.codeVerifier,
      dpop ? { DPoP: DPoP(flowClient, flow.keyPair) } : undefined
    )
    const tokens = await processAuthorizationCodeResponse(server, flowClient, response, {
      expectedNonce: flow.nonce,
      requireIdToken: true,
    })

    const claims = getValidatedIdTokenClaims(tokens)
    const accessClaims = decodeJwt(tokens.access_token).claims
    const webId = [claims?.webid, claims?.sub, accessClaims.webid, accessClaims.sub].find(
      (candidate): candidate is string => typeof candidate === 'string'
    )
    if (!webId) {
      throw new Error('the token response does not identify a WebID')
    }

    const session: StoredSession = {
      issuer: flow.issuer,
      clientId: flow.clientId,
      webId,
      keyPair: flow.keyPair,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: expiresAt(tokens),
    }
    await persist(session)
    pending = undefined
    await options.store.delete(PENDING_KEY)
    return sessionInfo(session)
  }

  async function restore(): Promise<BrowserSessionInfo | undefined> {
    let session: StoredSession | undefined
    try {
      session = await load()
    } catch {
      return undefined
    }
    if (!session) {
      return undefined
    }
    if (session.expiresAt - renewalMargin > now()) {
      return sessionInfo(session)
    }
    try {
      return sessionInfo(await refresh(session))
    } catch {
      await persist(undefined)
      return undefined
    }
  }

  const sessionFetch: WhatwgFetch = async (input, init) => {
    const activeSpan = trace.getSpan(context.active())
    const token = await accessToken()
    const request = new Request(input, init)
    const retry = request.clone()
    const keyPair = current?.keyPair
    if (!keyPair) {
      throw new Error('not signed in: there is no session DPoP key pair')
    }

    const send = async (attempt: Request, credential: string): Promise<Response> => {
      const headers = new Headers(attempt.headers)
      if (dpop) {
        headers.set('authorization', `DPoP ${credential}`)
        headers.set(
          'dpop',
          await createDpopProof({
            method: attempt.method,
            url: attempt.url,
            keyPair,
            accessToken: credential,
            now,
          })
        )
      } else {
        headers.set('authorization', `Bearer ${credential}`)
      }
      const requestWithHeaders = new Request(attempt, { headers })
      return activeSpan
        ? context.with(trace.setSpan(context.active(), activeSpan), () =>
            baseFetch(requestWithHeaders)
          )
        : baseFetch(requestWithHeaders)
    }

    const response = await send(request, token)
    if (response.status !== 401 || !current?.refreshToken) {
      return response
    }
    const refreshed = await refresh(current).catch(() => undefined)
    return refreshed ? send(retry, refreshed.accessToken) : response
  }

  async function logout(): Promise<void> {
    current = undefined
    pending = undefined
    await options.store.delete(SESSION_KEY)
    await options.store.delete(PENDING_KEY)
  }

  return {
    get issuer() {
      return current?.issuer ?? defaultIssuer
    },
    clientId,
    get webId() {
      return current?.webId
    },
    get dpopKeyPair() {
      return current?.keyPair ?? pending?.keyPair
    },
    get dpop() {
      return dpop
    },
    get isLoggedIn() {
      return current !== undefined
    },
    accessToken,
    login,
    handleRedirect,
    restore,
    fetch: sessionFetch,
    logout,
  }
}
