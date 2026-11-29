function decodeBase64Url(part: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(part, 'base64url').toString('utf8')
  }
  const padded = part.replaceAll('-', '+').replaceAll('_', '/')
  return atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
}

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(decodeBase64Url(part)) as Record<string, unknown>
}

export interface DecodedJwt {
  header: Record<string, unknown>
  claims: Record<string, unknown>
}

export function decodeJwt(token: string): DecodedJwt {
  const [header, payload] = token.split('.')
  if (!header || !payload) {
    throw new Error('not a JWS compact serialization')
  }
  return { header: decodePart(header), claims: decodePart(payload) }
}

export function jwtExpiresAt(token: string): number | undefined {
  try {
    const { claims } = decodeJwt(token)
    return typeof claims.exp === 'number' ? claims.exp * 1000 : undefined
  } catch {
    return undefined
  }
}
