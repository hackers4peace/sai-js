'use strict'

const CAPTURED = Symbol.for('sai.otel.httpCapture')
const MAX_BODY_BYTES = 64 * 1024
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g

function isCapturableContentType(contentType) {
  if (typeof contentType !== 'string' || contentType.length === 0) {
    return false
  }
  const value = contentType.split(';')[0].trim().toLowerCase()
  if (value.includes('octet-stream')) {
    return false
  }
  if (value.includes('x-ndjson') || value.includes('event-stream')) {
    return false
  }
  if (value.startsWith('application/') || value.startsWith('text/')) {
    return true
  }
  return value.endsWith('+json') || value.endsWith('+xml')
}

function truncate(body) {
  return body.length > MAX_BODY_BYTES ? `${body.slice(0, MAX_BODY_BYTES)}…[truncated]` : body
}

function redact(body) {
  return body.replaceAll(
    JWT_PATTERN,
    (token) =>
      `<jwt:${require('node:crypto').createHash('sha256').update(token).digest('base64url').slice(0, 12)}>`
  )
}

function toText(body) {
  if (typeof body === 'string') {
    return body
  }
  if (body instanceof URLSearchParams) {
    return body.toString()
  }
  return undefined
}

function record(span, key, value) {
  /* istanbul ignore next -- defensive: a broken span must never break the app */
  if (!span || typeof span.setAttribute !== 'function') {
    return
  }
  if (typeof span.isRecording === 'function' && !span.isRecording()) {
    return
  }
  span.setAttribute(key, value)
}

function parseJwks(contentType, url, body) {
  if (!/jwk-set\+json/iu.test(String(contentType))) {
    return undefined
  }
  try {
    const document = JSON.parse(body)
    if (!Array.isArray(document.keys)) {
      return undefined
    }
    return {
      url: String(url),
      count: document.keys.length,
      keys: JSON.stringify(
        document.keys.map((key) => ({
          kty: key.kty,
          crv: key.crv,
          alg: key.alg,
          kid: key.kid,
          use: key.use,
        }))
      ),
    }
  } catch {
    return undefined
  }
}

function captureResponseChunk(response, chunk) {
  if (chunk === undefined || chunk === null) {
    return
  }
  const state = response[CAPTURED] || (response[CAPTURED] = { body: '', skipped: false })
  if (state.skipped) {
    return
  }
  const contentType = response.getHeader && response.getHeader('content-type')
  if (state.body.length === 0 && !isCapturableContentType(contentType)) {
    state.skipped = true
    return
  }
  state.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
  if (state.body.length > MAX_BODY_BYTES) {
    state.body = state.body.slice(0, MAX_BODY_BYTES)
    state.truncated = true
    state.skipped = true
  }
}

function installFetchCapture(options) {
  const original = globalThis.fetch
  if (typeof original !== 'function' || original[CAPTURED]) {
    return
  }

  const wrapped = async function (input, init) {
    const { trace } = require('@opentelemetry/api')
    const span = trace.getActiveSpan()
    const requestBody = toText(init && init.body)
    if (requestBody !== undefined) {
      record(span, 'http.request.body', truncate(options.redact(requestBody)))
    }

    const response = await original.call(this, input, init)

    try {
      const contentType = response.headers.get('content-type') || ''
      const length = Number(response.headers.get('content-length') || 0)
      if (isCapturableContentType(contentType) && length <= MAX_BODY_BYTES) {
        const body = await response.clone().text()
        if (body.length > 0) {
          record(span, 'http.response.body', truncate(options.redact(body)))
          const jwks = parseJwks(contentType, response.url || input, body)
          if (jwks) {
            record(span, 'sai.jwks.url', jwks.url)
            record(span, 'sai.jwks.count', jwks.count)
            record(span, 'sai.jwks.keys', jwks.keys)
          }
        }
      }
    } catch {
      return response
    }
    return response
  }
  wrapped[CAPTURED] = true
  globalThis.fetch = wrapped
}

function installServerResponseCapture(options) {
  const { ServerResponse } = require('node:http')
  const originals = {
    write: ServerResponse.prototype.write,
    end: ServerResponse.prototype.end,
  }

  ServerResponse.prototype.write = function (chunk, ...rest) {
    try {
      captureResponseChunk(this, chunk)
    } catch {
      return originals.write.call(this, chunk, ...rest)
    }
    return originals.write.call(this, chunk, ...rest)
  }

  ServerResponse.prototype.end = function (chunk, ...rest) {
    try {
      captureResponseChunk(this, chunk)
      const state = this[CAPTURED]
      if (state && state.body.length > 0) {
        const { trace } = require('@opentelemetry/api')
        const span = trace.getActiveSpan()
        record(span, 'http.response.body', truncate(options.redact(state.body)))
        const jwks = parseJwks(this.getHeader('content-type'), this.req && this.req.url, state.body)
        if (jwks) {
          record(span, 'sai.jwks.url', jwks.url)
          record(span, 'sai.jwks.count', jwks.count)
          record(span, 'sai.jwks.keys', jwks.keys)
        }
      }
    } catch {
      return originals.end.call(this, chunk, ...rest)
    }
    return originals.end.call(this, chunk, ...rest)
  }
}

function installHttpCapture() {
  if (globalThis[CAPTURED]) {
    return
  }
  globalThis[CAPTURED] = true
  if (process.env.OTEL_CAPTURE_BODIES !== 'true') {
    return
  }

  const rawTokens = process.env.OTEL_CAPTURE_RAW_TOKENS === 'true'
  const config = { redact: rawTokens ? (body) => body : redact }
  installFetchCapture(config)
  installServerResponseCapture(config)
}

module.exports = {
  installHttpCapture,
  isCapturableContentType,
  redact,
  truncate,
  parseJwks,
  MAX_BODY_BYTES,
}
