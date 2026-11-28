function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  for (const byte of view) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
}

function encodeJson(value: unknown): string {
  return base64url(new TextEncoder().encode(JSON.stringify(value)))
}

export async function dpopThumbprint(key: CryptoKey | JsonWebKey): Promise<string> {
  const jwk = key instanceof CryptoKey ? await crypto.subtle.exportKey('jwk', key) : key
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })
  return base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical)))
}

export async function createDpopKeyPair(extractable = false): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, extractable, [
    'sign',
    'verify',
  ])
}

export interface DpopProofOptions {
  method: string
  url: string
  keyPair: CryptoKeyPair
  accessToken?: string
  nonce?: string
  now?: () => number
}

export function dpopHtu(url: string): string {
  const parsed = new URL(url)
  parsed.search = ''
  parsed.hash = ''
  return parsed.href
}

export async function createDpopProof(options: DpopProofOptions): Promise<string> {
  const publicJwk = await crypto.subtle.exportKey('jwk', options.keyPair.publicKey)
  const header = {
    typ: 'dpop+jwt',
    alg: 'ES256',
    jwk: { kty: 'EC', crv: 'P-256', x: publicJwk.x, y: publicJwk.y },
  }
  const claims: Record<string, unknown> = {
    jti: crypto.randomUUID(),
    htm: options.method.toUpperCase(),
    htu: dpopHtu(options.url),
    iat: Math.floor((options.now ?? (() => Date.now()))() / 1000),
  }
  if (options.accessToken) {
    claims.ath = base64url(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(options.accessToken))
    )
  }
  if (options.nonce) {
    claims.nonce = options.nonce
  }

  const signingInput = `${encodeJson(header)}.${encodeJson(claims)}`
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    options.keyPair.privateKey,
    new TextEncoder().encode(signingInput)
  )
  return `${signingInput}.${base64url(signature)}`
}
