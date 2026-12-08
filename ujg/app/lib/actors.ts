import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ACCOUNT_COOKIES,
  ACCOUNT_EMAILS,
  AGENT_IDS,
  AUTH_ORIGIN,
  UI_BASE_URL,
  VUEJECTRON_URL,
} from '../../../ui/authorization/e2e/support.ts'
import type { Account } from '../../../ui/authorization/e2e/support.ts'

/** The UJG directory (`ujg/`). */
export const ROOT = fileURLToPath(new URL('../..', import.meta.url))
/** The sai-js checkout: the stack, the seed, and the local packages. */
export const REPO = resolve(ROOT, '..')
export const PROFILES = join(ROOT, '.profiles')

export interface Actor {
  id: Account
  label: string
  role: string
  color: string
  email: string
  webid: string
  cookie: string
  pods: Array<string>
  peers: Array<string>
  vuejectron: boolean
  note: string
}

/** Scenario metadata that is not part of the e2e support module. */
type CastMeta = Omit<Actor, 'id' | 'email' | 'webid' | 'cookie'>

const cast = JSON.parse(readFileSync(join(ROOT, 'cast.json'), 'utf8')) as {
  actors: Record<Account, CastMeta>
}

export const URLS = {
  app: VUEJECTRON_URL,
  auth: UI_BASE_URL,
  authServer: AUTH_ORIGIN,
}

/**
 * The cast is assembled from the Playwright e2e support module
 * (`ui/authorization/e2e/support.ts`) so the account cookies, WebIDs, and
 * origins cannot drift between the interactive mesh and the test suite.
 */
export const ACTORS: Record<string, Actor> = Object.fromEntries(
  Object.entries(cast.actors).map(([id, meta]) => [
    id,
    {
      id: id as Account,
      ...meta,
      email: ACCOUNT_EMAILS[id as Account],
      webid: AGENT_IDS[id as Account],
      cookie: ACCOUNT_COOKIES[id as Account],
    },
  ])
)

export function actor(id: string): Actor {
  const found = ACTORS[id]
  if (!found) {
    throw new Error(`unknown role "${id}" (known: ${Object.keys(ACTORS).join(', ')})`)
  }
  return found
}

/** "alice,bob" → [alice, bob], validated and de-duplicated. */
export function parseRoles(list: string): Array<Actor> {
  const ids = [
    ...new Set(
      list
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    ),
  ]
  if (ids.length === 0) {
    throw new Error('no roles given (ROLES=alice,bob)')
  }
  return ids.map(actor)
}
