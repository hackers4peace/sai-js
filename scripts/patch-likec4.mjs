#!/usr/bin/env node
// Temporary local workaround until LikeC4 exposes the sequence-outline panel width.
//
// Upstream (packages/diagram/src/likec4diagram/state/machine.state.ready.walkthrough.ts):
//   clamp(roundDpr(width * 0.3), { min: 240, max: 500 })
//
// That single number is both the panel's inline width and the inset used by
// fitBoundsInViewport, so changing it keeps the panel and the auto-fit in sync
// (widening the panel with CSS only leaves the fit assuming 500px).
//
// Patches node_modules/likec4/react/index.mjs, which is what both `likec4 start`
// (dev server, pre-bundled by Vite) and `likec4 gen webcomponent` build from.
// Afterwards the Vite dep cache is dropped so the dev server re-optimizes.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const WIDTH_FACTOR = '0.35'
const MAX_WIDTH = 1600

const unpatched =
  /roundDpr\(\s*([A-Za-z_$][\w$]*)\s*\*\s*\.3\s*\)\s*,\s*\{\s*min:\s*240\s*,\s*max:\s*500\s*\}/
const patched =
  /roundDpr\(\s*([A-Za-z_$][\w$]*)\s*\*\s*\.35\s*\)\s*,\s*\{\s*min:\s*240\s*,\s*max:\s*1600\s*\}/

const require = createRequire(import.meta.url)
let pkgDir
try {
  pkgDir = dirname(require.resolve('likec4/package.json'))
} catch {
  console.error('[patch-likec4] likec4 is not installed, run `npm install` first')
  process.exit(1)
}

const { version } = require('likec4/package.json')
const bundle = join(pkgDir, 'react/index.mjs')

if (!existsSync(bundle)) {
  console.error(`[patch-likec4] ${bundle} not found (likec4 ${version})`)
  process.exit(1)
}

const source = readFileSync(bundle, 'utf8')

if (patched.test(source)) {
  console.log(
    `[patch-likec4] likec4 ${version} already patched (${WIDTH_FACTOR}, max ${MAX_WIDTH}px)`
  )
} else if (unpatched.test(source)) {
  writeFileSync(
    bundle,
    source.replace(
      unpatched,
      `roundDpr($1*.${WIDTH_FACTOR.replace('0.', '')}),{min:240,max:${MAX_WIDTH}}`
    )
  )
  console.log(
    `[patch-likec4] patched ${bundle}: outline panel = ${WIDTH_FACTOR} of the canvas, max ${MAX_WIDTH}px (likec4 ${version})`
  )
} else {
  console.error(
    '[patch-likec4] expected code not found - likec4 changed shape or version, update the pattern in this script'
  )
  process.exit(1)
}

// `likec4 start` serves a Vite-optimized copy of likec4/react from this cache, so a
// bundle optimized before the patch would keep serving the old numbers.
for (const cache of [join(pkgDir, 'node_modules/.vite'), join(pkgDir, '.vite')]) {
  if (existsSync(cache)) {
    rmSync(cache, { recursive: true, force: true })
    console.log(`[patch-likec4] cleared cached dev-server bundle: ${cache}`)
  }
}

console.log(
  '[patch-likec4] restart `likec4 start` if it is already running, then re-run `likec4 gen webcomponent`'
)
