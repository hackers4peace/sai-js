import type { WhatwgFetch } from '@janeirodigital/interop-utils'

import type { LwsCredential } from './credential.ts'
import { dpopThumbprint } from './dpop.ts'
import type { LwsAuthFetchOptions } from './fetch.ts'
import { createLwsAuthFetch } from './fetch.ts'
import type { BrowserSession } from './session.ts'
import { ACCESS_TOKEN_TYPE } from './tokens.ts'

export interface BrowserCredential extends LwsCredential {
  readonly dpopJkt: string
}

export async function createBrowserCredential(session: BrowserSession): Promise<BrowserCredential> {
  const dpopKeyPair = session.dpopKeyPair
  if (!dpopKeyPair) {
    throw new Error('the session has no DPoP key pair: sign in before creating a credential')
  }
  return {
    issuer: session.issuer,
    clientId: session.clientId,
    dpopKeyPair,
    subjectTokenType: ACCESS_TOKEN_TYPE,
    dpopJkt: await dpopThumbprint(dpopKeyPair.publicKey),
    getSubjectToken: () => session.accessToken(),
  }
}

export interface BrowserLwsFetchOptions extends Omit<LwsAuthFetchOptions, 'credential'> {
  session: BrowserSession
}

export async function createBrowserLwsFetch(options: BrowserLwsFetchOptions): Promise<WhatwgFetch> {
  const { session, ...fetchOptions } = options
  return createLwsAuthFetch({ ...fetchOptions, credential: await createBrowserCredential(session) })
}
