import type { SelfIssuedCredential } from '@hackers4peace/sai-auth'
import {
  ACCESS_TOKEN_TYPE,
  createDpopKeyPair,
  createSelfIssuedCredential,
} from '@hackers4peace/sai-auth'
import type { JwkGenerator } from '@solid/community-server'
import { SignJWT, calculateJwkThumbprint } from 'jose'

export interface BuildSelfIssuedCredentialOptions {
  issuer: string
  subject: string
  clientId: string
  jwkGenerator: JwkGenerator
  lifetime: number
  dpopKeyPair?: CryptoKeyPair
}

export async function createSelfIssuedCredentialWithJwk(
  options: BuildSelfIssuedCredentialOptions
): Promise<SelfIssuedCredential> {
  const privateKey = await options.jwkGenerator.getPrivateKey()
  const publicKey = await options.jwkGenerator.getPublicKey()
  const kid = await calculateJwkThumbprint(publicKey, 'sha256')
  const dpopKeyPair = options.dpopKeyPair ?? (await createDpopKeyPair())

  return createSelfIssuedCredential({
    issuer: options.issuer,
    subject: options.subject,
    clientId: options.clientId,
    dpopKeyPair,
    subjectTokenType: ACCESS_TOKEN_TYPE,
    lifetime: options.lifetime,
    sign: async ({ issuer, subject, clientId, audience, jkt, iat, exp, jti }) =>
      new SignJWT({
        client_id: clientId,
        azp: clientId,
        cnf: { jkt },
      })
        .setProtectedHeader({ alg: privateKey.alg, typ: 'at+jwt', kid })
        .setIssuer(issuer)
        .setSubject(subject)
        .setAudience(audience)
        .setIssuedAt(iat)
        .setExpirationTime(exp)
        .setJti(jti)
        .sign(privateKey),
  })
}
