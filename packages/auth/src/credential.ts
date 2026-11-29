import { dpopThumbprint } from './dpop.ts'
import { ACCESS_TOKEN_TYPE } from './tokens.ts'

export interface LwsCredential {
  readonly issuer: string
  readonly clientId: string
  readonly dpopKeyPair: CryptoKeyPair
  readonly subjectTokenType?: string
  getSubjectToken(audience?: string): Promise<string>
}

export interface SelfIssuedCredentialClaims {
  issuer: string
  subject: string
  clientId: string
  audience: string
  jkt: string
  iat: number
  exp: number
  jti: string
}

export interface SelfIssuedCredentialOptions {
  issuer: string
  subject: string
  clientId: string
  dpopKeyPair: CryptoKeyPair
  subjectTokenType?: string
  lifetime?: number
  now?: () => number
  sign(claims: SelfIssuedCredentialClaims): Promise<string>
}

export interface SelfIssuedCredential extends LwsCredential {
  readonly subject: string
  getSubjectToken(audience?: string): Promise<string>
}

export function createSelfIssuedCredential(
  options: SelfIssuedCredentialOptions
): SelfIssuedCredential {
  const now = options.now ?? (() => Date.now())
  const lifetime = options.lifetime ?? 300
  let thumbprint: Promise<string> | undefined

  function jkt(): Promise<string> {
    thumbprint ??= dpopThumbprint(options.dpopKeyPair.publicKey)
    return thumbprint
  }

  return {
    issuer: options.issuer,
    subject: options.subject,
    clientId: options.clientId,
    dpopKeyPair: options.dpopKeyPair,
    subjectTokenType: options.subjectTokenType ?? ACCESS_TOKEN_TYPE,
    async getSubjectToken(audience = options.issuer): Promise<string> {
      const iat = Math.floor(now() / 1000)
      return options.sign({
        issuer: options.issuer,
        subject: options.subject,
        clientId: options.clientId,
        audience,
        jkt: await jkt(),
        iat,
        exp: iat + lifetime,
        jti: crypto.randomUUID(),
      })
    },
  }
}
