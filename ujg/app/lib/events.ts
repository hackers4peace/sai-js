import { readFileSync } from 'node:fs'
import type { ClientRequest } from 'node:https'
import { request } from 'node:https'
import { join } from 'node:path'

import type { BrowserContext } from 'playwright'

import { URLS } from './actors.ts'
import { HOST_IP, carootDir } from './stack.ts'

export type EventKind = 'activity' | 'http' | 'error' | 'system'

export interface TimelineEvent {
  at: string
  role: string
  kind: EventKind
  summary: string
  detail?: unknown
}

export type Emit = (event: Omit<TimelineEvent, 'at'>) => void

/** The Vite dev servers: everything they serve is UI code, except navigations. */
const APP_HOSTS = new Set([new URL(URLS.app).hostname, new URL(URLS.auth).hostname])

/**
 * The HTTP lane: what a role's browser asks of the SAI services (auth,
 * registry, data pods, WebIDs), plus page navigations to see the redirects
 * between the app and the authorization UI. RPC failures travel as HTTP 200
 * with a Failure/Defect exit in the body (ui/authorization/e2e/support.ts
 * attachDiagnostics), so those are read and flagged too.
 */
export function tapHttp(context: BrowserContext, role: string, emit: Emit): void {
  context.on('response', async (response) => {
    const request = response.request()
    const url = new URL(request.url())
    if (!url.hostname.endsWith('.docker') || request.method() === 'OPTIONS') {
      return
    }
    if (APP_HOSTS.has(url.hostname) && request.resourceType() !== 'document') {
      return
    }
    if (url.pathname === '/.sai/events' || url.pathname.startsWith('/otlp')) {
      return
    }
    const status = response.status()
    // a 401 is the first leg of the LWS/OAuth handshake (challenge → token → retry)
    let kind: EventKind = status >= 400 && status !== 401 ? 'error' : 'http'
    let rpc = ''
    if (url.pathname.endsWith('/.sai/api')) {
      rpc = request.postData()?.match(/"tag":"([A-Za-z]+)"/)?.[1] ?? 'rpc'
      const body = await response.text().catch(() => '')
      if (/"Failure"|"Defect"/.test(body)) {
        kind = 'error'
      }
    }
    const location = response.headers()['location']
    const where = `${url.host}${url.pathname}`
    emit({
      role,
      kind,
      summary: `${request.method()} ${status} ${where}${rpc ? ` · ${rpc}` : ''}${location ? ` → ${location}` : ''}${status === 401 ? ' · auth challenge' : ''}`,
      detail: { url: request.url(), type: request.resourceType() },
    })
  })
}

interface StreamMessage {
  type?: string
  activity?: { type?: string | Array<string>; status?: string; [key: string]: unknown }
  [key: string]: unknown
}

function summarize(message: StreamMessage): string {
  if (message.type === 'activity' && message.activity) {
    const types = [message.activity.type ?? []].flat().filter((type) => type !== 'Activity')
    return `${types.join(', ') || 'Activity'} · ${message.activity.status ?? '?'}`
  }
  return message.type ?? 'message'
}

/**
 * The SAI activity stream of one role, read directly from this process with the
 * role's account cookie (the same GET /.sai/events the e2e watchActivityDone
 * helper uses). Nothing is opened in the role's browser window. Until the role
 * is signed in the stream answers 401; the tap retries every 2 seconds.
 * Returns a stop function that aborts the stream and its retry timer.
 */
export function tapActivity(role: string, cookie: string, emit: Emit): () => void {
  const target = new URL(`${URLS.authServer}/.sai/events`)
  let stopped = false
  let lastStatus = ''
  let current: ClientRequest | undefined
  let retry: NodeJS.Timeout | undefined

  const setStatus = (status: string): void => {
    if (status !== lastStatus) {
      lastStatus = status
      emit({ role, kind: 'system', summary: `activity stream: ${status}` })
    }
  }

  const accept = (line: string): void => {
    try {
      const message = JSON.parse(line) as StreamMessage
      if (message.type === 'heartbeat') {
        return // keep-alive, every few seconds
      }
      emit({ role, kind: 'activity', summary: summarize(message), detail: message })
    } catch {
      emit({ role, kind: 'activity', summary: 'unparsed line', detail: line })
    }
  }

  const later = (): void => {
    if (stopped) {
      return
    }
    retry = setTimeout(connect, 2000)
  }

  const connect = (): void => {
    if (stopped) {
      return
    }
    let settled = false
    const finish = (status?: string): void => {
      if (settled || stopped) {
        return
      }
      settled = true
      current = undefined
      if (status) {
        setStatus(status)
      }
      later()
    }
    const req = request(
      {
        host: HOST_IP,
        port: 443,
        servername: target.hostname,
        path: `${target.pathname}${target.search}`,
        headers: {
          host: target.hostname,
          cookie: `css-account=${cookie}`,
          accept: 'application/x-ndjson',
        },
        ca: readFileSync(join(carootDir(), 'rootCA.pem')),
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          finish(`not signed in (${res.statusCode})`)
          return
        }
        setStatus('connected')
        res.setEncoding('utf8')
        let buffer = ''
        res.on('data', (chunk: string) => {
          buffer += chunk
          let newline = buffer.indexOf('\n')
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim()
            buffer = buffer.slice(newline + 1)
            if (line) {
              accept(line)
            }
            newline = buffer.indexOf('\n')
          }
        })
        res.on('end', () => finish('disconnected'))
        res.on('error', (error) => finish(`error: ${error.message}`))
      }
    )
    current = req
    req.on('error', (error) => {
      if (!stopped) {
        finish(`error: ${error.message}`)
      }
    })
    req.end()
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(retry)
    current?.destroy()
  }
}
