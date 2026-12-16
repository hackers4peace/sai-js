// Journey Mesh web executor for the UJG.
//
// Wraps @journey-mesh/executor-playwright so a journey drives the UJG's own
// persistent role windows (over their CDP ports) when they are open, instead of
// launching a separate browser. This is what makes the interactions visible in
// the windows opened by `devbox run ujg` / `devbox run ujg:reset`, and lets the
// panel's HTTP and activity taps see the journey traffic.
//
// Any actor without a reachable UJG window falls back to the executor's own
// Playwright browser, so the job still runs standalone (for example in CI).
import { readFileSync } from 'node:fs'

import {
  toPlaywrightLocator,
  toPlaywrightObservationLocator,
} from '@journey-mesh/executor-playwright'
import { journeyMeshPlugin as playwright } from '@journey-mesh/executor-playwright/plugin'
import type { Browser, BrowserContext, Page } from 'playwright'
import { chromium } from 'playwright'

// support.ts sits in the repository's CommonJS-scoped root, so import its default export.
import support from '../../ui/authorization/e2e/support.ts'

const supportModule = support as unknown as {
  signIn: (context: BrowserContext, account: string) => Promise<void>
  VUEJECTRON_URL: string
  AUTH_ORIGIN: string
  UI_BASE_URL: string
}
const signIn = supportModule.signIn
// App, authorization UI and auth service: clear all three so a reused UJG
// profile starts from the Login button and the consent screen again.
const resetOrigins = [
  supportModule.VUEJECTRON_URL,
  supportModule.AUTH_ORIGIN,
  supportModule.UI_BASE_URL,
].map((url) => new URL(url).origin)

type ActorId = string

interface ConnectedActor {
  browser: Browser
  page: Page
}

interface Router {
  connect(actorIds: ReadonlyArray<ActorId>): Promise<boolean>
  pageFor(actorId: ActorId): Promise<Page | undefined>
  close(): Promise<void>
}

const cast = JSON.parse(readFileSync(new URL('../cast.json', import.meta.url), 'utf8')) as {
  actors: Record<string, unknown>
}
const roleOrder = Object.keys(cast.actors)

/** `urn:sai:persona:bob` -> `bob`, matched against the UJG cast keys. */
function roleOf(actorId: ActorId): string | undefined {
  const tail = actorId.split(/[/#:]/).filter(Boolean).pop()?.toLowerCase()
  return tail && roleOrder.includes(tail) ? tail : undefined
}

const seeded = new WeakSet<Page>()

/** Presence checks and clicks use different highlight colours (override with env). */
const CHECK_COLOR = process.env.UJG_CHECK_COLOR ?? '#4dabf7'
const CLICK_COLOR = process.env.UJG_CLICK_COLOR ?? '#ffd43b'

function highlightStyle(operation: Record<string, any>): Record<string, string> {
  const color = operation.kind === 'state' ? CHECK_COLOR : CLICK_COLOR
  return {
    outline: `3px solid ${color}`,
    outlineOffset: '2px',
    backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`,
    borderRadius: '4px',
  }
}

/** Highlight the operation's target with Playwright's Locator.highlight(). */
async function highlightOperation(
  page: Page,
  operation: Record<string, any>
): Promise<() => Promise<void>> {
  let locator:
    | {
        first: () => { highlight: (options: unknown) => Promise<{ dispose: () => Promise<void> }> }
      }
    | undefined
  if (operation.kind === 'state') {
    locator = await toPlaywrightObservationLocator(page as never, operation.target.bindings)
  } else if (operation.kind === 'transition') {
    const bindings = operation.observation?.bindings
    if (bindings?.length) {
      locator = await toPlaywrightObservationLocator(page as never, bindings)
    } else {
      const step = (operation.interaction?.materializations ?? [])
        .flatMap((materialization: any) => materialization.steps ?? [])
        .find((item: any) => item.locator)
      if (!step?.locator) {
        return async () => undefined
      }
      locator = await toPlaywrightLocator(page as never, step.locator)
    }
  }
  if (!locator) {
    return async () => undefined
  }
  const handle = await locator.first().highlight({ style: highlightStyle(operation) })
  return async () => {
    await handle.dispose().catch(() => undefined)
  }
}

interface PlanLocator {
  id?: string
  role?: string
  accessibleName?: string
  accessibleDescription?: string
  extensions?: Record<string, { selector?: string } | undefined>
}

function describeLocator(locator: PlanLocator | undefined): string {
  if (!locator) {
    return 'element'
  }
  if (locator.role) {
    const name = locator.accessibleName ?? locator.accessibleDescription
    return name ? `${locator.role} "${name}"` : locator.role
  }
  const css = locator.extensions?.['urn:openuji:playwright:css']?.selector
  if (css) {
    return `css ${css}`
  }
  return locator.id ?? 'element'
}

function planLocators(operation: Record<string, any>): Array<PlanLocator> {
  if (operation.kind === 'state') {
    return (operation.target?.bindings ?? []).flatMap((binding: any) => binding.locators ?? [])
  }
  const observed = (operation.observation?.bindings ?? []).flatMap(
    (binding: any) => binding.locators ?? []
  )
  if (observed.length) {
    return observed
  }
  return (operation.interaction?.materializations ?? []).flatMap((materialization: any) =>
    (materialization.steps ?? []).flatMap((step: any) => (step.locator ? [step.locator] : []))
  )
}

function logOperation(operation: Record<string, any>): void {
  if (process.env.UJG_ACTION_LOG === '0') {
    return
  }
  const locators = planLocators(operation)
  const target = locators.length ? locators.map(describeLocator).join(' / ') : 'element'
  const role = roleOf(operation.actorId) ?? operation.actorId
  if (operation.kind === 'state') {
    console.log(`  [${role}] wait for ${target} — ${operation.state?.label ?? operation.state?.id}`)
  } else if (operation.kind === 'transition') {
    console.log(
      `  [${role}] click ${target} — ${operation.transition?.label ?? operation.transition?.id}`
    )
  }
}

/** Seed the cast account session cookie so both the UJG windows (quick login) and the fallback browser start signed in to the account. */
async function ensureAccountSession(page: Page, actorId: ActorId): Promise<void> {
  if (seeded.has(page)) {
    return
  }
  seeded.add(page)
  const role = roleOf(actorId)
  if (role) {
    await signIn(page.context(), role)
  }
}

/**
 * Log the app out of its own Vuejectron OIDC session (IndexedDB, service
 * workers, app-origin cookies) before the journey starts, so a reused UJG
 * window starts at the Login button instead of the previous run's dashboard.
 * The account session cookie on auth.docker is unaffected and re-seeded above.
 */
async function resetAppSession(page: Page): Promise<void> {
  try {
    const cdp = await page.context().newCDPSession(page)
    for (const origin of resetOrigins) {
      await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
    }
    await cdp.detach()
  } catch {
    // Best effort: a fresh fallback context has no session to clear anyway.
  }
}

function createRouter(basePort: number, headless: boolean): Router {
  const connections = new Map<ActorId, Promise<ConnectedActor | undefined>>()

  async function connectOne(actorId: ActorId): Promise<ConnectedActor | undefined> {
    const role = roleOf(actorId)
    if (!role) {
      return undefined
    }
    const port = basePort + roleOrder.indexOf(role)
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        timeout: 2000,
      })
      const context = browser.contexts()[0]
      const page = context?.pages().find((candidate) => !candidate.isClosed())
      if (!page) {
        await browser.close().catch(() => undefined)
        return undefined
      }
      await resetAppSession(page)
      if (!headless) {
        await page.bringToFront().catch(() => undefined)
      }
      return { browser, page }
    } catch {
      return undefined
    }
  }

  function pageFor(actorId: ActorId): Promise<ConnectedActor | undefined> {
    let pending = connections.get(actorId)
    if (!pending) {
      pending = connectOne(actorId)
      connections.set(actorId, pending)
    }
    return pending
  }

  return {
    async connect(actorIds) {
      const results = await Promise.all(actorIds.map(pageFor))
      return results.every((result) => result !== undefined)
    },
    async pageFor(actorId) {
      const connected = await pageFor(actorId)
      return connected && !connected.page.isClosed() ? connected.page : undefined
    },
    async close() {
      for (const pending of connections.values()) {
        const connected = await pending.catch(() => undefined)
        await connected?.browser.close().catch(() => undefined)
      }
      connections.clear()
    },
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

export const journeyMeshPlugin = {
  ...playwright,
  parse(options: Record<string, unknown>, ...rest: Array<unknown>) {
    const { cdpBasePort, stepDelayMs, ...playwrightOptions } = options
    const settings = (playwright.parse as (...args: Array<unknown>) => Record<string, unknown>)(
      playwrightOptions,
      ...rest
    )
    const port = cdpBasePort === undefined ? 9300 : Number(cdpBasePort)
    if (!Number.isInteger(port) || port < 0) {
      throw new Error('cdpBasePort must be a non-negative integer')
    }
    const delay = stepDelayMs === undefined ? 0 : Number(stepDelayMs)
    if (!Number.isFinite(delay) || delay < 0) {
      throw new Error('stepDelayMs must be a non-negative number')
    }
    return { ...settings, cdpBasePort: port, stepDelayMs: delay }
  },
  create(settings: Record<string, unknown>, context: unknown, helpers: unknown) {
    const { cdpBasePort, stepDelayMs, ...playwrightSettings } = settings
    const base = (
      playwright.create as (...args: Array<unknown>) => {
        createSession: (input: unknown) => Record<string, unknown> & {
          start: () => Promise<void>
          pageForOperation: (operation: { actorId: ActorId }) => Promise<Page>
          assertState: (operation: unknown) => Promise<void>
          performTransition: (operation: unknown, decision: unknown) => Promise<void>
          recordControlFlow?: (operation: unknown) => Promise<void>
          observers: { executionStarted: () => Promise<void> }
          browser: unknown
          close?: () => Promise<void>
        }
      }
    )(playwrightSettings, context, helpers)

    return {
      ...base,
      createSession(input: unknown) {
        const session = base.createSession(input)
        const plan = (input as { context: { plan: { operations: Array<{ actorId: ActorId }> } } })
          .context.plan
        const actorIds = [...new Set(plan.operations.map((operation) => operation.actorId))]
        const headless = playwrightSettings.headless !== false
        const router = createRouter(Number(cdpBasePort), headless)
        const originalStart = session.start.bind(session)
        const originalPageForOperation = session.pageForOperation.bind(session)
        const delay = Number(stepDelayMs)
        const signal = (input as { context?: { signal?: AbortSignal } }).context?.signal

        let clearHighlight: (() => Promise<void>) | undefined
        const showHighlight = async (operation: Record<string, any>): Promise<void> => {
          await clearHighlight?.()
          clearHighlight = undefined
          try {
            const page = await session.pageForOperation(operation as never)
            const dispose = await highlightOperation(page, operation)
            clearHighlight = dispose
            const timer = setTimeout(
              () => {
                void dispose()
              },
              Math.max(800, delay + 500)
            )
            timer.unref?.()
          } catch {
            // Highlighting is best-effort and never fails an operation.
          }
        }

        const originalAssertState = session.assertState.bind(session)
        session.assertState = async (operation) => {
          logOperation(operation as Record<string, any>)
          await originalAssertState(operation)
          await showHighlight(operation as Record<string, any>)
          if (delay > 0) {
            await pause(delay, signal)
          }
        }
        const originalPerformTransition = session.performTransition.bind(session)
        session.performTransition = async (operation, decision) => {
          logOperation(operation as Record<string, any>)
          await showHighlight(operation as Record<string, any>)
          if (delay > 0) {
            await pause(Math.min(delay, 250), signal)
          }
          await originalPerformTransition(operation, decision)
          if (delay > 0) {
            await pause(delay, signal)
          }
        }
        const originalRecordControlFlow = session.recordControlFlow?.bind(session)
        if (originalRecordControlFlow) {
          session.recordControlFlow = async (operation) => {
            await originalRecordControlFlow(operation)
            if (delay > 0) {
              await pause(delay, signal)
            }
          }
        }

        session.pageForOperation = async (operation) => {
          const cdpPage = await router.pageFor(operation.actorId)
          const page = cdpPage ?? (await originalPageForOperation(operation))
          await ensureAccountSession(page, operation.actorId)
          return page
        }

        session.start = async () => {
          if (await router.connect(actorIds)) {
            await session.observers.executionStarted()
            // All operations resolve to the UJG windows; satisfy requireStarted()
            // without launching the executor's own browser.
            session.browser = {}
            return
          }
          await originalStart()
        }

        session.close = async () => {
          await router.close()
        }

        return session
      },
    }
  },
}
