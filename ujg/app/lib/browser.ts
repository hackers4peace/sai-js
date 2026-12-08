import type { BrowserContext } from 'playwright'

import type { Actor } from './actors.ts'
import { HOST_IP, traefikSpki } from './stack.ts'

/** INSECURE=1: last-resort blanket certificate bypass. */
export const INSECURE = process.env.INSECURE === '1'

/**
 * Chromium switches every UJG browser needs:
 * - *.docker resolves to the Traefik port published on localhost, so neither
 *   /etc/hosts, /etc/resolver nor docker-mac-net-connect is required;
 * - the Traefik dev certificate is accepted by its key hash, which also lets
 *   the service workers register (they refuse an untrusted certificate).
 */
export function chromiumArgs(extra: Array<string> = []): Array<string> {
  return [
    `--host-resolver-rules=MAP *.docker ${HOST_IP}`,
    `--ignore-certificate-errors-spki-list=${traefikSpki()}`,
    ...(INSECURE ? ['--ignore-certificate-errors'] : []),
    ...extra,
  ]
}

/** A corner badge on every page of every origin: whose browser is this. */
export async function addRoleBadge(context: BrowserContext, actor: Actor): Promise<void> {
  await context.addInitScript(
    ({ label, role, color }) => {
      const mount = (): void => {
        if (document.getElementById('__sai-role')) {
          return
        }
        const badge = document.createElement('div')
        badge.id = '__sai-role'
        badge.textContent = `${label} · ${role}`
        // invisible to role/label queries and never in the way of a click
        badge.setAttribute('aria-hidden', 'true')
        Object.assign(badge.style, {
          position: 'fixed',
          left: '8px',
          bottom: '8px',
          zIndex: '2147483647',
          padding: '3px 10px',
          borderRadius: '999px',
          background: color,
          color: '#fff',
          font: '600 11px/1.5 system-ui, sans-serif',
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          pointerEvents: 'none',
          boxShadow: '0 1px 3px rgba(0,0,0,.35)',
        })
        document.documentElement.append(badge)
      }
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mount)
      } else {
        mount()
      }
    },
    { label: actor.label, role: actor.role, color: actor.color }
  )
}
