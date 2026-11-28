import type { WhatwgFetch } from '@janeirodigital/interop-utils'
import { setBodyAttribute, setTokenAttributes, withSpan } from '@janeirodigital/interop-utils'
import { context, trace } from '@opentelemetry/api'
import type {
  AuthorizationServer,
  Client,
  RecognizedTokenTypes,
  TokenEndpointResponse,
} from 'oauth4webapi'
import {
  DPoP,
  None,
  customFetch,
  genericTokenEndpointRequest,
  processGenericTokenEndpointResponse,
} from 'oauth4webapi'

export const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ID_JAG_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id-jag'
export const ID_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id_token'
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token'

const ID_JAG_RESPONSE_TOKEN_TYPE = 'n_a'

export interface TokenEndpoint {
  issuer: string
  tokenEndpoint: string
}

interface TokenRequestOptions {
  fetch?: WhatwgFetch
}

function authorizationServer(endpoint: TokenEndpoint): AuthorizationServer {
  return {
    issuer: endpoint.issuer,
    token_endpoint: endpoint.tokenEndpoint,
  }
}

async function tokenExchange(
  endpoint: TokenEndpoint,
  clientId: string,
  parameters: Record<string, string>,
  options: TokenRequestOptions & {
    dpopKeyPair?: CryptoKeyPair
    recognizedTokenTypes?: RecognizedTokenTypes
  } = {}
): Promise<TokenEndpointResponse> {
  const as = authorizationServer(endpoint)
  const client: Client = { client_id: clientId }
  const requestOptions: Parameters<typeof genericTokenEndpointRequest>[5] = {}

  const activeSpan = trace.getSpan(context.active())
  const baseFetch = options.fetch ?? globalThis.fetch
  requestOptions[customFetch] = (input: RequestInfo | URL, init?: RequestInit) =>
    activeSpan
      ? context.with(trace.setSpan(context.active(), activeSpan), () =>
          baseFetch(input as RequestInfo, init)
        )
      : baseFetch(input, init)

  if (options.dpopKeyPair) {
    requestOptions.DPoP = DPoP(client, options.dpopKeyPair)
  }

  const response = await genericTokenEndpointRequest(
    as,
    client,
    None(),
    TOKEN_EXCHANGE_GRANT,
    new URLSearchParams(parameters),
    requestOptions
  )
  return processGenericTokenEndpointResponse(as, client, response, {
    recognizedTokenTypes: options.recognizedTokenTypes,
  })
}

export interface IdJagRequest extends TokenRequestOptions {
  uas: string
  tokenEndpoint: string
  audience: string
  resource?: string
  subjectToken: string
  subjectTokenType?: string
  dpopKeyPair: CryptoKeyPair
  clientId: string
  scope?: string
  extraParameters?: Record<string, string>
  accessClaim?: unknown
}

export async function requestIdJag(request: IdJagRequest): Promise<string> {
  const subjectTokenType = request.subjectTokenType ?? ACCESS_TOKEN_TYPE
  const parameters: Record<string, string> = {
    requested_token_type: ID_JAG_TOKEN_TYPE,
    audience: request.audience,
    subject_token: request.subjectToken,
    subject_token_type: subjectTokenType,
  }
  if (request.resource !== undefined) {
    parameters.resource = request.resource
  }
  if (request.accessClaim !== undefined) {
    parameters.access = JSON.stringify(request.accessClaim)
  }
  if (request.scope !== undefined) {
    parameters.scope = request.scope
  }
  Object.assign(parameters, request.extraParameters ?? {})

  return withSpan('sai-lws', 'sai.lws.request-id-jag', async (span): Promise<string> => {
    span.setAttributes({
      'sai.lws.grant_type': TOKEN_EXCHANGE_GRANT,
      'sai.lws.requested_token_type': ID_JAG_TOKEN_TYPE,
      'sai.lws.subject_token_type': subjectTokenType,
      'sai.lws.audience': request.audience,
      'sai.lws.client_auth_method': 'none',
      ...(request.scope === undefined ? {} : { 'sai.lws.requested_scope': request.scope }),
      ...(request.resource === undefined ? {} : { 'sai.lws.resource': request.resource }),
    })
    setTokenAttributes(span, 'subject', request.subjectToken)
    if (request.accessClaim !== undefined) {
      span.setAttribute('sai.lws.access', JSON.stringify(request.accessClaim))
    }
    setBodyAttribute(span, 'sai.lws.request.body', new URLSearchParams(parameters).toString())

    const body = await tokenExchange(
      {
        issuer: request.uas,
        tokenEndpoint: request.tokenEndpoint,
      },
      request.clientId,
      parameters,
      {
        fetch: request.fetch,
        dpopKeyPair: request.dpopKeyPair,
        recognizedTokenTypes: { [ID_JAG_RESPONSE_TOKEN_TYPE]: () => undefined },
      }
    )
    setBodyAttribute(span, 'sai.lws.response.body', JSON.stringify(body))
    setTokenAttributes(span, 'id-jag', body.access_token)
    return body.access_token
  })
}

export interface AccessTokenRequest extends TokenRequestOptions {
  ras: TokenEndpoint
  idJag: string
  resource: string
  clientId: string
}

export async function requestAccessToken(
  request: AccessTokenRequest
): Promise<{ accessToken: string; expiresIn: number }> {
  const parameters = {
    subject_token: request.idJag,
    subject_token_type: ID_JAG_TOKEN_TYPE,
    resource: request.resource,
  }

  return withSpan(
    'sai-lws',
    'sai.lws.exchange-access-token',
    async (span): Promise<{ accessToken: string; expiresIn: number }> => {
      span.setAttributes({
        'sai.lws.grant_type': TOKEN_EXCHANGE_GRANT,
        'sai.lws.subject_token_type': ID_JAG_TOKEN_TYPE,
        'sai.lws.resource': request.resource,
        'sai.lws.audience': request.ras.issuer,
        'sai.lws.client_auth_method': 'none',
      })
      setTokenAttributes(span, 'id-jag', request.idJag)
      setBodyAttribute(span, 'sai.lws.request.body', new URLSearchParams(parameters).toString())

      const body = await tokenExchange(request.ras, request.clientId, parameters, {
        fetch: request.fetch,
      })
      setBodyAttribute(span, 'sai.lws.response.body', JSON.stringify(body))
      setTokenAttributes(span, 'access', body.access_token)
      return {
        accessToken: body.access_token,
        expiresIn: typeof body.expires_in === 'number' ? body.expires_in : 300,
      }
    }
  )
}
