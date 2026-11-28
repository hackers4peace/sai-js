import { randomUUID } from 'node:crypto'

import { ODRL_ID_JAG_CONTEXT } from '@janeirodigital/interop-utils'
import type { JwkGenerator } from '@solid/community-server'
import type { JWK } from 'jose'
import { calculateJwkThumbprint, importJWK, SignJWT } from 'jose'

export const ID_JAG_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id-jag'

export const ID_JAG_JWT_TYPE = 'oauth-id-jag+jwt'

export interface IdJagAccessClaim {
  access: unknown
  context?: string
}

export class IdJagIssuer {
  public readonly issuer: string
  public readonly lifetime: number

  private readonly jwkGenerator: JwkGenerator

  public constructor(issuer: string, jwkGenerator: JwkGenerator, lifetime = 300) {
    this.issuer = issuer
    this.jwkGenerator = jwkGenerator
    this.lifetime = lifetime
  }

  public async getPublicJwk(): Promise<JWK> {
    const jwk: JWK = { ...(await this.jwkGenerator.getPublicKey()) }
    jwk.kid = await calculateJwkThumbprint(jwk)
    jwk.use = 'sig'
    return jwk
  }

  public async issue(
    subject: string,
    client: string,
    audience: string,
    claim?: IdJagAccessClaim
  ): Promise<string> {
    const privateJwk = await this.jwkGenerator.getPrivateKey()
    const key = await importJWK(privateJwk, this.jwkGenerator.alg)
    const kid = (await this.getPublicJwk()).kid
    const payload: Record<string, unknown> = { client_id: client }
    if (claim) {
      payload['@context'] = claim.context ?? ODRL_ID_JAG_CONTEXT
      payload.access = claim.access
    }
    return new SignJWT(payload)
      .setProtectedHeader({ alg: this.jwkGenerator.alg, typ: ID_JAG_JWT_TYPE, kid })
      .setSubject(subject)
      .setIssuer(this.issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(`${this.lifetime}s`)
      .setJti(randomUUID())
      .sign(key)
  }
}
