import { execFileSync, spawn } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { request } from 'node:https'
import { connect } from 'node:net'
import { join } from 'node:path'

import { AGENT_IDS } from '../../../ui/authorization/e2e/support.ts'
import { REPO, ROOT, URLS, actor } from './actors.ts'

/** Where Traefik's :443 is published (SAI_HOST_IP to point at a VM instead). */
export const HOST_IP = process.env.SAI_HOST_IP ?? '127.0.0.1'

const TRAEFIK_CERT = join(REPO, 'environments/dev/traefik/certs/cert.pem')
const FUSEKI = 'http://localhost:3030'

/** The sai-js compose file + the UJG overlay. */
const COMPOSE_ARGS = [
  'compose',
  '--project-directory',
  REPO,
  '-f',
  join(REPO, 'docker-compose.yaml'),
  '-f',
  join(ROOT, 'compose.override.yaml'),
]

let caroot: string | undefined
export function carootDir(): string {
  if (caroot) {
    return caroot
  }
  if (process.env.CAROOT) {
    caroot = process.env.CAROOT
    return caroot
  }
  caroot = execFileSync('mkcert', ['-CAROOT'], { encoding: 'utf8' }).trim()
  return caroot
}

/** Everything the UJG needs from the checkout; tells what is missing. */
export function checkSetup(): void {
  const checks: Array<[string, string]> = [
    ['root dependencies', join(REPO, 'node_modules')],
    ['built packages', join(REPO, 'packages/components/dist/workers/main.js')],
    ['ui/authorization dependencies', join(REPO, 'ui/authorization/node_modules')],
    ['examples/vuejectron dependencies', join(REPO, 'examples/vuejectron/node_modules')],
    ['services/id dependencies', join(REPO, 'services/id/node_modules')],
    ['TLS certificate', TRAEFIK_CERT],
  ]
  const missing = checks.filter(([, path]) => !existsSync(path))
  if (missing.length) {
    throw new Error(
      `setup incomplete (${missing.map(([what]) => what).join(', ')}): see ujg/README.md`
    )
  }
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' })
  } catch {
    throw new Error('Docker is not running')
  }
}

export interface RunOptions {
  cwd?: string
  /** Called with every output line while the child runs. */
  onLine?: (line: string) => void
}

/** Run a child to completion; resolve with stdout, reject on a non-zero exit. */
export function run(file: string, args: Array<string>, options: RunOptions = {}): Promise<string> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(file, args, {
      cwd: options.cwd ?? REPO,
      env: { ...process.env, CAROOT: carootDir() },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let output = ''
    const collect = (chunk: Buffer, isStdout: boolean): void => {
      const text = chunk.toString()
      if (isStdout) {
        stdout += text
      }
      output += text
      for (const line of text.split('\n')) {
        if (line.trim()) {
          options.onLine?.(line.trim())
        }
      }
    }
    child.stdout?.on('data', (chunk: Buffer) => collect(chunk, true))
    child.stderr?.on('data', (chunk: Buffer) => collect(chunk, false))
    child.on('error', rejectRun)
    child.on('exit', (code) => {
      if (code === 0) {
        resolveRun(stdout)
      } else {
        rejectRun(new Error(`${file} ${args.join(' ')} exited ${code}\n${output.slice(-2000)}`))
      }
    })
  })
}

export function compose(args: Array<string>, onLine?: (line: string) => void): Promise<string> {
  return run('docker', [...COMPOSE_ARGS, ...args], { onLine })
}

/** Run a script of the sai-js checkout with this Node. */
export function repoNode(args: Array<string>, onLine?: (line: string) => void): Promise<string> {
  return run(process.execPath, args, { cwd: REPO, onLine })
}

/**
 * Base64 SHA-256 of the Traefik dev certificate's public key, for Chromium's
 * --ignore-certificate-errors-spki-list: the browser then accepts exactly this
 * certificate without the mkcert CA being in the macOS keychain (no sudo) and
 * without the blanket --ignore-certificate-errors.
 */
export function traefikSpki(): string {
  const cert = new X509Certificate(readFileSync(TRAEFIK_CERT))
  const der = cert.publicKey.export({ type: 'spki', format: 'der' })
  return createHash('sha256').update(der).digest('base64')
}

/**
 * GET a *.docker URL through the published Traefik port, verifying TLS against
 * the mkcert CA. Resolves with the status code (the body is not read), or
 * undefined when unreachable.
 */
export function probe(url: string, cookie?: string): Promise<number | undefined> {
  const target = new URL(url)
  return new Promise((resolveProbe) => {
    const req = request(
      {
        host: HOST_IP,
        port: 443,
        servername: target.hostname,
        path: `${target.pathname}${target.search}`,
        headers: { host: target.hostname, ...(cookie ? { cookie } : {}) },
        ca: readFileSync(join(carootDir(), 'rootCA.pem')),
        timeout: 5000,
      },
      (res) => {
        resolveProbe(res.statusCode)
        req.destroy()
      }
    )
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolveProbe(undefined))
    req.end()
  })
}

/** GET a *.docker resource as text (following redirects), e.g. a WebID as Turtle. */
export function fetchText(url: string, accept: string, hops = 3): Promise<string> {
  const target = new URL(url)
  return new Promise((resolveFetch, rejectFetch) => {
    const req = request(
      {
        host: HOST_IP,
        port: 443,
        servername: target.hostname,
        path: `${target.pathname}${target.search}`,
        headers: { host: target.hostname, accept },
        ca: readFileSync(join(carootDir(), 'rootCA.pem')),
        timeout: 10_000,
      },
      (res) => {
        const location = res.headers.location
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          location &&
          hops > 0
        ) {
          res.resume()
          fetchText(new URL(location, url).href, accept, hops - 1).then(resolveFetch, rejectFetch)
          return
        }
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (body += chunk))
        res.on('end', () => resolveFetch(body))
      }
    )
    req.on('timeout', () => req.destroy(new Error(`timeout fetching ${url}`)))
    req.on('error', rejectFetch)
    req.end()
  })
}

const READY_URLS = [
  `${URLS.authServer}/.well-known/openid-configuration`,
  'https://reg.docker/',
  AGENT_IDS.alice,
  URLS.app,
  URLS.auth,
]

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolvePort) => {
    const socket = connect({ host: '127.0.0.1', port, timeout: 2000 })
    const done = (open: boolean): void => {
      socket.destroy()
      resolvePort(open)
    }
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

async function until(
  what: string,
  check: () => Promise<boolean>,
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`${what} not ready after ${Math.round(timeoutMs / 1000)}s`)
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1000)
    })
  }
}

/**
 * Wait until the services answer. A cold Community Solid Server boot through
 * Docker Desktop's bind mount takes several minutes.
 */
export async function waitReady(timeoutMs = 360_000): Promise<void> {
  // the seed talks to these directly on their published ports
  await until('Temporal', () => portOpen(7233), timeoutMs)
  await until('Garage', () => portOpen(3903), timeoutMs)
  await until(
    'Fuseki',
    async () => (await fetch(`${FUSEKI}/$/ping`).catch(() => undefined))?.ok ?? false,
    timeoutMs
  )
  for (const url of READY_URLS) {
    await until(url, async () => ((await probe(url)) ?? 500) < 500, timeoutMs)
  }
}

export async function stackRunning(): Promise<boolean> {
  const out = await run('docker', [...COMPOSE_ARGS, 'ps', '--status', 'running', '--services'])
  const running = new Set(out.split('\n').map((line) => line.trim()))
  return ['router', 'auth', 'registry', 'data', 'worker', 'id', 'fuseki', 'ui', 'vuejectron'].every(
    (s) => running.has(s)
  )
}

/**
 * The fixture is there when Fuseki holds Alice's registry and the auth server
 * knows her account cookie (Postgres has no volume: a recreated container is
 * empty).
 */
export async function isSeeded(): Promise<boolean> {
  const ask = await fetch(`${FUSEKI}/reg-alice/sparql`, {
    method: 'POST',
    headers: {
      'content-type': 'application/sparql-query',
      accept: 'application/sparql-results+json',
    },
    body: 'ASK { GRAPH ?g { ?s ?p ?o } }',
  }).catch(() => undefined)
  if (!ask?.ok || !((await ask.json()) as { boolean?: boolean }).boolean) {
    return false
  }
  const status = await probe(
    `${URLS.authServer}/.sai/events`,
    `css-account=${actor('alice').cookie}`
  )
  return status === 200
}

/**
 * test/temporal-idle.ts: block until no workflow runs and none started since
 * `since`. Resolves true when activity was observed.
 */
export async function temporalIdle(quietMs: number, since?: Date): Promise<boolean> {
  const args = ['test/temporal-idle.ts', String(quietMs), ...(since ? [since.toISOString()] : [])]
  return (await repoNode(args)).includes('activity')
}
