// SAI UJG.
//
//   devbox run ujg                 stack up (if needed) → seed (if needed) → role windows + panel
//   ROLES=alice,kim devbox run ujg which roles to open (default alice,bob)
//   LOGIN=manual devbox run ujg    sign in through the login form instead of the seeded cookie
//   devbox run ujg:reset           start from a freshly re-seeded world
//   devbox run ujg:stop            shut the stack down
//   JOURNEY=share-project devbox run ujg   open the cast and run a scripted journey
//   STEP_MS=1500 JOURNEY=share-project devbox run ujg   slower step pacing
//
// Each role is an isolated, persistent Chromium (own cookies, storage, service
// workers) with Vuejectron and the Authorization UI open. The panel window
// (http://localhost:7700) shows the cast and a live timeline, and can add
// roles and reset the world.

import { readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'

import { chromium } from 'playwright'
import type { BrowserContext } from 'playwright'

import { signIn } from '../../ui/authorization/e2e/support.ts'
import { journey } from '../journeys/index.ts'
import type { Actor } from './lib/actors.ts'
import { ACTORS, PROFILES, ROOT, URLS, actor, parseRoles } from './lib/actors.ts'
import { addRoleBadge, chromiumArgs } from './lib/browser.ts'
import type { Emit, TimelineEvent } from './lib/events.ts'
import { tapActivity, tapHttp } from './lib/events.ts'
import type { JourneyContext, JourneySession } from './lib/journey.ts'
import { resetWorld, seed } from './lib/seed.ts'
import { checkSetup, compose, fetchText, isSeeded, stackRunning, waitReady } from './lib/stack.ts'

const PORT = 7700
const PANEL_URL = `http://localhost:${PORT}`
const LOGIN_MANUAL = process.env.LOGIN === 'manual'
const HEADLESS = process.env.HEADLESS === '1'
/** JOURNEY=share-project runs a scripted journey after opening the windows. */
const JOURNEY_ID = process.env.JOURNEY?.trim() || undefined
/** STEP_MS is the pause after each journey step, so the viewer can follow it. */
const STEP_MS = Number(process.env.STEP_MS ?? 800)
/** PLAYWRIGHT_CHROMIUM: a system Chromium (NixOS, distro package) instead of the bundled one. */
const CHROMIUM = process.env.PLAYWRIGHT_CHROMIUM || undefined
/** SCREEN=WxH overrides the measured screen (logical pixels). */
const SCREEN = process.env.SCREEN?.split('x').map(Number)
const HISTORY_LIMIT = 2000

if (Number(process.versions.node.split('.')[0]) < 26) {
  console.error(`Node 26 required (got ${process.version}): use devbox`)
  process.exit(1)
}

if (process.argv[2] === 'stop') {
  await compose(['down', '--remove-orphans'], (line) => console.log(line))
  process.exit(0)
}

type RoleSession = JourneySession

const sessions = new Map<string, RoleSession>()
const history: Array<TimelineEvent> = []
const clients = new Set<ServerResponse>()
let observer: BrowserContext | undefined
let phase = 'starting'
let shuttingDown = false

const emit: Emit = (event) => {
  const full: TimelineEvent = { at: new Date().toISOString(), ...event }
  history.push(full)
  if (history.length > HISTORY_LIMIT) {
    history.shift()
  }
  const frame = `data: ${JSON.stringify(full)}\n\n`
  for (const client of clients) {
    client.write(frame)
  }
  if (event.kind !== 'http') {
    console.log(`[${event.role}] ${event.summary}`)
  }
}
const stackLog = (summary: string): void => emit({ role: 'stack', kind: 'system', summary })

function setPhase(next: string): void {
  phase = next
  stackLog(next)
}

interface Area {
  x: number
  y: number
  w: number
  h: number
}

/** Where the role windows tile: the screen minus the panel column on the right. */
let rolesArea: Area = { x: 0, y: 25, w: 1280, h: 775 }

/** Grid slot for the n-th of `count` role windows. */
function slot(index: number, count: number): Array<string> {
  const cols = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / cols)
  const w = Math.floor(rolesArea.w / cols)
  const h = Math.floor(rolesArea.h / rows)
  const x = rolesArea.x + (index % cols) * w
  const y = rolesArea.y + Math.floor(index / cols) * h
  return [`--window-position=${x},${y}`, `--window-size=${w},${h}`]
}

/**
 * CDP_PORT=9300: each role window also listens for the Chrome DevTools
 * Protocol on 9300 + its position in actors.json (alice 9300, bob 9301, …),
 * so scripts can drive the very windows you are looking at
 * (chromium.connectOverCDP('http://127.0.0.1:9300')).
 */
function cdpPort(who: Actor): Array<string> {
  if (!process.env.CDP_PORT) {
    return []
  }
  const port = Number(process.env.CDP_PORT) + Object.keys(ACTORS).indexOf(who.id)
  return [`--remote-debugging-port=${port}`]
}

async function openRole(who: Actor, index: number, count: number): Promise<void> {
  const context = await chromium.launchPersistentContext(join(PROFILES, who.id), {
    headless: HEADLESS,
    executablePath: CHROMIUM,
    viewport: null,
    ignoreHTTPSErrors: true,
    args: chromiumArgs([...slot(index, count), ...cdpPort(who)]),
  })
  // "Copy link" on invitations (scenario 04) writes the clipboard
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URLS.auth })
  await addRoleBadge(context, who)
  if (!LOGIN_MANUAL) {
    await signIn(context, who.id)
  }
  tapHttp(context, who.id, emit)

  const app = context.pages()[0] ?? (await context.newPage())
  await app.goto(URLS.app)
  const auth = await context.newPage()
  await auth.goto(URLS.auth)
  await tapActivity(context, who.id, emit)
  await app.bringToFront()

  const session: RoleSession = { actor: who, context, app, auth }
  sessions.set(who.id, session)
  context.on('close', () => {
    if (sessions.get(who.id) === session) {
      sessions.delete(who.id)
      if (!shuttingDown && phase === 'ready') {
        emit({ role: who.id, kind: 'system', summary: 'window closed' })
      }
    }
  })
  emit({
    role: who.id,
    kind: 'system',
    summary: `opened (${LOGIN_MANUAL ? 'manual login' : 'quick login'})`,
  })
}

async function openRoles(list: Array<Actor>): Promise<void> {
  // one window at a time: parallel launches race on the window placement
  for (const [index, who] of list.entries()) {
    await openRole(who, index, list.length)
  }
}

/**
 * The panel docks as a column on the right of the screen; the role windows
 * tile the rest. The panel's own window measures the screen.
 */
async function openPanel(): Promise<void> {
  observer = await chromium.launchPersistentContext(join(PROFILES, '_panel'), {
    headless: HEADLESS,
    executablePath: CHROMIUM,
    viewport: null,
  })
  const page = observer.pages()[0] ?? (await observer.newPage())
  await page.goto(PANEL_URL)
  if (HEADLESS) {
    return
  }
  const screen = SCREEN
    ? { x: 0, y: 25, w: SCREEN[0], h: SCREEN[1] - 25 }
    : await page.evaluate(() => {
        const s = window.screen as Screen & { availLeft: number; availTop: number }
        return { x: s.availLeft, y: s.availTop, w: s.availWidth, h: s.availHeight }
      })
  const cdp = await observer.newCDPSession(page)
  const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number }
  const dock = async (width: number): Promise<number> => {
    await cdp.send('Browser.setWindowBounds', {
      windowId,
      bounds: { left: screen.x + screen.w - width, top: screen.y, width, height: screen.h },
    })
    const { bounds } = (await cdp.send('Browser.getWindowBounds', { windowId })) as {
      bounds: { width: number }
    }
    return bounds.width
  }
  // Chrome enforces a minimum window width: dock again with the width it applied
  let width = await dock(Math.round(screen.w * 0.3))
  width = await dock(width)
  rolesArea = { x: screen.x, y: screen.y, w: screen.w - width, h: screen.h }
}

async function reset(): Promise<void> {
  const active = [...sessions.values()].map((session) => session.actor)
  setPhase('resetting the world')
  try {
    for (const session of Array.from(sessions.values())) {
      await session.context.close()
    }
    sessions.clear()
    await resetWorld(stackLog)
    for (const who of active) {
      rmSync(join(PROFILES, who.id), { recursive: true, force: true })
    }
    await openRoles(active)
    setPhase('ready')
  } catch (error) {
    emit({ role: 'stack', kind: 'error', summary: `reset failed: ${String(error)}` })
    phase = 'ready'
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

function state(): unknown {
  const cast = Object.fromEntries(
    Object.entries(ACTORS).map(([id, { cookie: _cookie, ...rest }]) => [id, rest])
  )
  return { cast, active: [...sessions.keys()], phase, login: LOGIN_MANUAL ? 'manual' : 'quick' }
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', PANEL_URL)
  const [, verb, id] = url.pathname.split('/')

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(readFileSync(join(ROOT, 'app/panel.html')))
    return
  }
  if (req.method === 'GET' && url.pathname === '/state') {
    return json(res, 200, state())
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    for (const event of history) {
      res.write(`data: ${JSON.stringify(event)}\n\n`)
    }
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  if (req.method === 'GET' && verb === 'webid') {
    // public document: fetched here as Turtle, since a browser would download it
    const who = ACTORS[id ?? '']
    if (!who) {
      return json(res, 404, { error: 'unknown role' })
    }
    const turtle = await fetchText(who.webid, 'text/turtle')
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    res.end(`# ${who.webid}\n\n${turtle}`)
    return
  }
  if (req.method !== 'POST') {
    return json(res, 404, { error: 'not found' })
  }
  if (phase !== 'ready') {
    return json(res, 409, { error: `busy: ${phase}` })
  }
  if (verb === 'reset') {
    void reset()
    return json(res, 202, { ok: true })
  }
  let who: Actor
  try {
    who = actor(id ?? '')
  } catch (error) {
    return json(res, 400, { error: String(error) })
  }
  const session = sessions.get(who.id)
  if (verb === 'roles') {
    if (!session) {
      await openRole(who, sessions.size, sessions.size + 1)
    }
    return json(res, 200, { ok: true })
  }
  if (!session) {
    return json(res, 409, { error: `${who.id} is not open` })
  }
  if (verb === 'focus') {
    await session.app.bringToFront()
    return json(res, 200, { ok: true })
  }
  if (verb === 'open') {
    const target = url.searchParams.get('target') ?? 'app'
    if (target === 'app' || target === 'auth') {
      if (session[target].isClosed()) {
        session[target] = await session.context.newPage()
        await session[target].goto(target === 'app' ? URLS.app : URLS.auth)
      }
      await session[target].bringToFront()
    } else {
      return json(res, 400, { error: `unknown target ${target}` })
    }
    return json(res, 200, { ok: true })
  }
  return json(res, 404, { error: 'not found' })
}

const server = createServer((req, res) => {
  route(req, res).catch((error: unknown) => json(res, 500, { error: String(error) }))
})

async function shutdown(): Promise<void> {
  if (shuttingDown) {
    return
  }
  shuttingDown = true
  console.log(
    '\nclosing the windows; the stack keeps running (devbox run ujg:stop to shut it down)'
  )
  for (const client of clients) {
    client.end()
  }
  server.close()
  await Promise.allSettled([...sessions.values()].map((session) => session.context.close()))
  await observer?.close().catch(() => undefined)
  process.exit(0)
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())

// ── start ──
try {
  const selected = JOURNEY_ID ? journey(JOURNEY_ID) : undefined
  const requested = process.env.ROLES ? parseRoles(process.env.ROLES) : undefined
  const roles = requested ?? (selected ? selected.roles.map(actor) : parseRoles('alice,bob'))
  if (selected) {
    for (const id of selected.roles) {
      if (!roles.some((who) => who.id === id)) {
        throw new Error(`JOURNEY=${selected.id} needs ROLES to include ${id}`)
      }
    }
  }
  checkSetup()
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', (error: NodeJS.ErrnoException) =>
      rejectListen(
        error.code === 'EADDRINUSE'
          ? new Error(`port ${PORT} is in use: is the UJG already running?`)
          : error
      )
    )
    server.listen(PORT, '127.0.0.1', resolveListen)
  })
  await openPanel()
  console.log(`panel: ${PANEL_URL}`)

  const wasRunning = await stackRunning()
  // idempotent: starts what is missing, recreates what compose.override.yaml changed.
  // No --wait: it fails on the one-shot setup containers once they have exited;
  // waitReady checks the services themselves.
  setPhase(wasRunning ? 'checking the SAI stack' : 'starting the SAI stack')
  await compose(['up', '-d', '--remove-orphans'], stackLog)
  setPhase('waiting for the services (a cold start takes a few minutes)')
  await waitReady()
  if (process.argv.includes('--reset') || (wasRunning && !(await isSeeded()))) {
    // running services may cache storage records from an earlier seed
    setPhase('resetting the world')
    await resetWorld(stackLog)
  } else if (!(await isSeeded())) {
    setPhase('seeding the cast')
    await seed(stackLog)
  }
  setPhase('opening role windows')
  await openRoles(roles)

  if (selected) {
    setPhase(`journey: ${selected.title}`)
    const pause = (ms = STEP_MS): Promise<void> =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      })
    const ctx: JourneyContext = {
      session(id) {
        const found = sessions.get(id)
        if (!found) {
          throw new Error(`role ${id} is not open`)
        }
        return found
      },
      async step(summary) {
        stackLog(`▶ ${summary}`)
        await pause()
      },
      pause,
      appOrigin: URLS.app,
      uiOrigin: URLS.auth,
    }
    try {
      await selected.run(ctx)
      stackLog(`journey complete: ${selected.title}`)
    } catch (error) {
      const summary = error instanceof Error ? error.message : String(error)
      emit({ role: 'stack', kind: 'error', summary: `journey failed: ${summary}` })
      console.error(`journey failed: ${summary}`)
    }
  }

  setPhase('ready')
  console.log('ready: Ctrl-C closes the windows')
} catch (error) {
  phase = 'failed'
  emit({
    role: 'stack',
    kind: 'error',
    summary: error instanceof Error ? error.message : String(error),
  })
  console.error(error instanceof Error ? error.message : error)
  if (!observer) {
    process.exit(1)
  }
  console.error('the panel stays open with the log; Ctrl-C to quit')
}
