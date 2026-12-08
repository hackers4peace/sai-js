import { compose, repoNode, temporalIdle, waitReady } from './stack.ts'

const ATTEMPTS = 6
const RESTARTED = ['auth', 'registry', 'data', 'worker', 'id']

type Log = (line: string) => void

async function seedEnv(log: Log): Promise<void> {
  const out = await repoNode(['packages/repl/cmd.ts', '--', 'seed-env'], log)
  // the CLI reports a failure on stdout but still exits 0
  if (!out.includes('Data seeded successfully')) {
    throw new Error('seed-env did not report success')
  }
}

/**
 * Seed the repo fixture and wait until it has settled — the loop of
 * ui/authorization/e2e/fixtures.ts seedFixtures(): drain Temporal,
 * seed, and re-seed if any workflow started after the seed, because that
 * workflow may have written over the fixture.
 */
export async function seed(log: Log): Promise<void> {
  await waitReady()
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const since = new Date()
    await temporalIdle(0)
    await seedEnv(log)
    if (!(await temporalIdle(1000, since))) {
      return
    }
    log(`workflows started after seed ${attempt}/${ATTEMPTS}; seeding again`)
  }
  throw new Error('the fixture did not settle: workflows kept starting after the seed')
}

/**
 * Back to the seeded starting state. Every seed provisions new per-pod storage
 * records that running services may still hold cached, so they restart after.
 */
export async function resetWorld(log: Log): Promise<void> {
  await seed(log)
  log(`restarting ${RESTARTED.join(', ')}`)
  await compose(['restart', ...RESTARTED])
  await waitReady()
  // drain whatever the restart kicked off before anyone starts playing
  await temporalIdle(1000)
}
