import type { SelfIssuedCredential } from '@elfpavlik/lws-auth'
import type { WhatwgFetch } from '@janeirodigital/interop-utils'

import { isSaiUrl, isWithinBaseUrl } from './util/url.js'

export class SaiSession {
  public constructor(
    readonly credential: SelfIssuedCredential,
    private readonly authIdJagFetch: WhatwgFetch,
    private readonly storageFetch: WhatwgFetch
  ) {}

  get webid(): string {
    return this.credential.subject
  }

  get clientId(): string {
    return this.credential.clientId
  }

  get issuer(): string {
    return this.credential.issuer
  }

  get dpopKeyPair(): CryptoKeyPair {
    return this.credential.dpopKeyPair
  }

  generateSelfIssuedAccessToken(audience = this.issuer): Promise<string> {
    return this.credential.getSubjectToken(audience)
  }

  authFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    return isSaiUrl(url) || isWithinBaseUrl(url, this.issuer)
      ? this.authIdJagFetch(url, init)
      : this.storageFetch(url, init)
  }
}
