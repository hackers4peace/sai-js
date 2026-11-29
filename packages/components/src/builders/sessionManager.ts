import type {
  LwsAuthFetchOptions,
  LwsImpersonationOptions,
  SelfIssuedCredential,
} from '@hackers4peace/sai-auth'
import { createIdJagFetch, createLwsAuthFetch } from '@hackers4peace/sai-auth'
import type { WhatwgFetch } from '@hackers4peace/sai-utils'

import { EnvJwkGenerator } from '../EnvJwkGenerator.js'
import { SaiSession } from '../SaiSession.js'
import { SessionManager } from '../SessionManager.js'
import { createSelfIssuedCredentialWithJwk } from '../util/selfIssuedCredential.js'
import { agentId } from '../util/uriTemplates.js'
import { saiAudience } from '../util/url.js'

export function buildSessionManager(): SessionManager {
  const jwkGenerator = new EnvJwkGenerator(process.env.CSS_ENCODED_PRIVATE_JWK)
  return new SessionManager(process.env.CSS_BASE_URL, jwkGenerator, process.env.CSS_REG_ORIGIN, 60)
}

interface BuiltCredential {
  credential: SelfIssuedCredential
  dpopKeyPair: CryptoKeyPair
  issuer: string
  clientId: string
}

async function buildCredential(
  webid: string,
  clientId?: string,
  expiration = 60
): Promise<BuiltCredential> {
  const baseUrl = process.env.CSS_BASE_URL
  const jwkGenerator = new EnvJwkGenerator(process.env.CSS_ENCODED_PRIVATE_JWK)
  const resolvedClientId = clientId ?? agentId(webid)

  const credential = await createSelfIssuedCredentialWithJwk({
    issuer: baseUrl,
    subject: webid,
    clientId: resolvedClientId,
    jwkGenerator,
    lifetime: expiration * 60,
  })

  return {
    credential,
    dpopKeyPair: credential.dpopKeyPair,
    issuer: baseUrl,
    clientId: resolvedClientId,
  }
}

function createSession(
  credential: SelfIssuedCredential,
  storageFetch = createLwsAuthFetch({ credential })
): SaiSession {
  return new SaiSession(
    credential,
    createIdJagFetch({ credential, audience: saiAudience }),
    storageFetch
  )
}

export async function buildSelfIssuedCredential(
  webid: string,
  clientId?: string,
  expiration = 60
): Promise<
  BuiltCredential & {
    oidc: SaiSession
    session: SaiSession
  }
> {
  const built = await buildCredential(webid, clientId, expiration)
  const session = createSession(built.credential)
  return { ...built, oidc: session, session }
}

export async function buildOidcSession(
  webid: string,
  clientId?: string,
  expiration = 60
): Promise<SaiSession> {
  return (await buildSelfIssuedCredential(webid, clientId, expiration)).session
}

export async function buildSaiSession(
  webid: string,
  clientId?: string,
  expiration = 60
): Promise<SaiSession> {
  return buildOidcSession(webid, clientId, expiration)
}

export interface BuildLwsFetchOptions {
  impersonation?: LwsImpersonationOptions
  accessClaim?: LwsAuthFetchOptions['accessClaim']
}

export async function buildLwsFetch(
  webid: string,
  clientId?: string,
  options: BuildLwsFetchOptions = {}
): Promise<WhatwgFetch> {
  const { credential } = await buildCredential(webid, clientId)
  return createLwsAuthFetch({
    credential,
    ...(options.accessClaim ? { accessClaim: options.accessClaim } : {}),
    ...(options.impersonation ? { impersonation: options.impersonation } : {}),
  })
}
