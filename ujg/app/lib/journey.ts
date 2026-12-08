import type { BrowserContext, Locator, Page } from 'playwright'

import type { Actor } from './actors.ts'

export const FIRST_LOAD_TIMEOUT = 30_000
export const WORKFLOW_TIMEOUT = 60_000

export interface JourneySession {
  actor: Actor
  context: BrowserContext
  app: Page
  auth: Page
}

export interface Journey {
  id: string
  title: string
  description: string
  /** Roles the journey drives; `ROLES` defaults to these when `JOURNEY` is set. */
  roles: Array<string>
  run: (ctx: JourneyContext) => Promise<void>
}

export interface JourneyContext {
  session: (id: string) => JourneySession
  /** Announce a step in the panel timeline and give the viewer a beat to follow it. */
  step: (summary: string) => Promise<void>
  pause: (ms?: number) => Promise<void>
  appOrigin: string
  uiOrigin: string
}

/**
 * Sign one persistent app page in through the app's Login → Authorization UI
 * → Sign In round trip. The seeded account cookie is already on the context
 * (`signIn` in main.ts); the app's own OIDC session lives in its profile, so a
 * warm profile can skip straight to the agent list.
 */
export async function signInVuejectron(ctx: JourneyContext, id: string): Promise<void> {
  const { actor, app } = ctx.session(id)
  const appOrigin = new URL(ctx.appOrigin).origin
  const uiOrigin = new URL(ctx.uiOrigin).origin
  const login = app.getByRole('button', { name: 'Login', exact: true })
  const home = app.getByRole('link', { name: actor.label, exact: true })
  const appBar = app.locator('.v-app-bar')

  for (let attempt = 0; attempt < 2; attempt++) {
    await app.goto(ctx.appOrigin)
    // The app renders either its login form or the authenticated app bar; wait
    // for whichever appears instead of probing `isVisible` during the redirect.
    await appBar.or(login).first().waitFor({ state: 'visible', timeout: FIRST_LOAD_TIMEOUT })

    if (await login.isVisible().catch(() => false)) {
      await login.click()
      await app.waitForURL((url) => url.origin === uiOrigin && url.pathname === '/authorize', {
        timeout: FIRST_LOAD_TIMEOUT,
      })
      const signIn = app.getByRole('button', { name: 'Sign In', exact: true })
      await signIn.waitFor({ state: 'visible', timeout: FIRST_LOAD_TIMEOUT })
      await signIn.click()
      await app.waitForURL((url) => url.origin === appOrigin, { timeout: FIRST_LOAD_TIMEOUT })
      // The callback renders the authenticated layout; only then is the
      // dashboard link (or the agent route) stable.
      await appBar.waitFor({ state: 'visible', timeout: FIRST_LOAD_TIMEOUT })
    }

    // A login return can land on the agent route (`restorePath`/default route);
    // the dashboard is the stable starting point for every journey.
    if (new URL(app.url()).pathname !== '/') {
      await app.goto(ctx.appOrigin)
    }
    if (await home.isVisible().catch(() => false)) {
      return
    }
  }

  const body = await app
    .locator('body')
    .innerText()
    .catch(() => '')
  throw new Error(`could not sign ${id} in at ${app.url()}: ${body.slice(0, 500)}`)
}

/** Wait until a locator is visible. */
export async function visible(locator: Locator, timeout = FIRST_LOAD_TIMEOUT): Promise<void> {
  await locator.waitFor({ state: 'visible', timeout })
}

/**
 * Wait for a control's actionability (including `enabled`). `click({ trial })`
 * runs the same checks as a click without dispatching it.
 */
export async function enabled(locator: Locator, timeout = WORKFLOW_TIMEOUT): Promise<void> {
  await locator.click({ trial: true, timeout })
}

/** Wait until the locator's trimmed texts equal `expected`, ignoring order. */
export async function texts(
  locator: Locator,
  expected: Array<string>,
  timeout = WORKFLOW_TIMEOUT
): Promise<void> {
  const wanted = expected.map((text) => text.trim()).sort()
  const deadline = Date.now() + timeout
  for (;;) {
    const actual = (await locator.allInnerTexts().catch(() => []))
      .map((text) => text.trim())
      .filter(Boolean)
    if (
      actual.length === wanted.length &&
      actual
        .slice()
        .sort()
        .every((text, index) => text === wanted[index])
    ) {
      return
    }
    if (Date.now() >= deadline) {
      throw new Error(`expected [${wanted.join(', ')}], got [${actual.join(', ')}]`)
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 250)
    })
  }
}
