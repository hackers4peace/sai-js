import type { Span } from '@opentelemetry/api'
import { decodeJwt, decodeProtectedHeader } from 'jose'

export type TokenRole = 'subject' | 'id-jag' | 'access'

export interface TokenCaptureOptions {
  raw?: boolean
}

function sha256(value: string): string | undefined {
  try {
    const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } })
      .process
    const crypto = proc?.getBuiltinModule?.('node:crypto') as
      | typeof import('node:crypto')
      | undefined
    return crypto?.createHash('sha256').update(value).digest('base64url')
  } catch {
    return undefined
  }
}

const STRING_CLAIMS = ['iss', 'sub', 'client_id', 'azp', 'jti', 'scope'] as const
const NUMERIC_CLAIMS = ['exp', 'iat', 'nbf'] as const
const HEADER_FIELDS = ['typ', 'alg', 'kid'] as const

const CAPTURE_CONFIG_KEY: symbol = Symbol.for('sai.otel.capture')

export interface CaptureConfig {
  tokens?: boolean
  bodies?: boolean
  rawTokens?: boolean
}

export function configureTokenCapture(config: CaptureConfig | undefined): void {
  ;(globalThis as Record<symbol, unknown>)[CAPTURE_CONFIG_KEY] = config
}

function captureConfig(): CaptureConfig | undefined {
  return (globalThis as Record<symbol, unknown>)[CAPTURE_CONFIG_KEY] as CaptureConfig | undefined
}

export function isTokenCaptureEnabled(): boolean {
  return captureConfig()?.tokens ?? process.env.OTEL_CAPTURE_TOKENS === 'true'
}

export function isRawTokenCaptureEnabled(): boolean {
  return captureConfig()?.rawTokens ?? process.env.OTEL_CAPTURE_RAW_TOKENS === 'true'
}

function setStringAttributes(span: Span, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string') {
      span.setAttribute(key, value)
    }
  }
}

export function setTokenAttributes(
  span: Span,
  role: TokenRole,
  token: string,
  options: TokenCaptureOptions = {}
): void {
  if (!span.isRecording() || !isTokenCaptureEnabled()) {
    return
  }

  const prefix = `sai.token.${role}`
  span.setAttribute(`${prefix}.bytes`, token.length)
  const digest = sha256(token)
  if (digest) {
    span.setAttribute(`${prefix}.sha256`, digest)
  }

  const raw = options.raw ?? isRawTokenCaptureEnabled()
  if (raw) {
    span.setAttribute(`${prefix}.jwt`, token)
  }

  let header: Record<string, unknown> | undefined
  try {
    header = decodeProtectedHeader(token)
  } catch {
    return
  }

  setStringAttributes(
    span,
    Object.fromEntries(HEADER_FIELDS.map((field) => [`${prefix}.${field}`, header?.[field]]))
  )
  if (header !== undefined) {
    span.setAttribute(`${prefix}.header`, JSON.stringify(header))
  }

  let claims: Record<string, unknown>
  try {
    claims = decodeJwt(token) as Record<string, unknown>
  } catch (error: unknown) {
    span.setAttribute(`${prefix}.invalid`, (error as Error).message)
    return
  }

  span.setAttribute(`${prefix}.claims`, JSON.stringify(claims))
  setStringAttributes(
    span,
    Object.fromEntries(STRING_CLAIMS.map((claim) => [`${prefix}.${claim}`, claims[claim]]))
  )
  for (const claim of NUMERIC_CLAIMS) {
    const value = claims[claim]
    if (typeof value === 'number') {
      span.setAttribute(`${prefix}.${claim}`, value)
    }
  }

  const aud = claims.aud
  if (typeof aud === 'string') {
    span.setAttribute(`${prefix}.aud`, aud)
  } else if (Array.isArray(aud) && aud.every((value) => typeof value === 'string')) {
    span.setAttribute(`${prefix}.aud`, aud)
  }

  const cnf = claims.cnf
  if (
    cnf !== null &&
    typeof cnf === 'object' &&
    typeof (cnf as { jkt?: unknown }).jkt === 'string'
  ) {
    span.setAttribute(`${prefix}.cnf_jkt`, (cnf as { jkt: string }).jkt)
  }
}

export function isBodyCaptureEnabled(): boolean {
  return captureConfig()?.bodies ?? process.env.OTEL_CAPTURE_BODIES === 'true'
}

const MAX_BODY_BYTES = 64 * 1024

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu

export function setBodyAttribute(span: Span, key: string, body: string): void {
  if (!span.isRecording() || !isBodyCaptureEnabled()) {
    return
  }
  const redacted = isRawTokenCaptureEnabled() ? body : redactTokens(body)
  span.setAttribute(
    key,
    redacted.length > MAX_BODY_BYTES ? `${redacted.slice(0, MAX_BODY_BYTES)}…[truncated]` : redacted
  )
}

function redactTokens(body: string): string {
  return body.replaceAll(JWT_PATTERN, (token) => {
    const digest = sha256(token)
    return `<jwt:${digest ? digest.slice(0, 12) : 'redacted'}>`
  })
}
