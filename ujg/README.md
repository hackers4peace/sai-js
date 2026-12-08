# User journey graph (UJG)

Play the seeded SAI world as Alice, Bob, Kim, or Dan, each in an isolated browser
window, and watch what happens as they authorize apps, share, request access,
invite, and revoke.

The UJG runs against **this checkout**: the local compose stack, the
local `packages/*` build, and the local `environments/data` seed. It can wait
for you to play, or run a scripted journey across the same persistent windows.
It is not a test suite:

- one persistent Chromium profile per role (separate cookies, storage, service
  workers, and IndexedDB);
- a panel at <http://localhost:7700> with the cast, a live timeline of SAI
  activities, HTTP requests, errors, and system events, plus a **Reset world**
  button;
- optional CDP ports so a script can drive the same windows you are looking at.

## Run

```bash
# one-time: root dependencies, built packages and certs
npm ci
npx turbo run build --filter='./packages/*'
make cert-install

# UI, demo app and id service (each has its own lockfile)
npm ci --prefix ui/authorization
npm ci --prefix examples/vuejectron
npm ci --prefix services/id

# the UJG itself
npm ci --prefix ujg
./ujg/node_modules/.bin/playwright install chromium   # not needed if you set PLAYWRIGHT_CHROMIUM

# macOS only: the UI, Vuejectron and id containers run node:26-slim, so a host
# `npm ci` gives them Darwin native bindings. Install those three inside Linux:
# for dir in ui/authorization examples/vuejectron services/id; do
#   docker run --rm -v "$PWD:/sai" -w "/sai/$dir" node:26-slim npm ci --no-audit --no-fund
# done

# everyday
devbox run ujg             # stack up (if needed) → seed (if needed) → windows + panel
devbox run ujg:stop        # shut the stack down

# or run a journey across the mesh
JOURNEY=share-project devbox run ujg
```

`npm run ujg` works too when the shell already has Node 26 and `mkcert`
on `PATH`. `devbox run ujg` is the supported path because the devbox
shell pins Node 26 and exports `CAROOT`.

The first start takes several minutes while the Solid servers boot; later
starts are fast because the stack keeps running between sessions. The stack
uses several GB of Docker memory — raise the Docker VM limit if services get
OOM-killed.

On NixOS (or any host where Playwright's bundled Chromium cannot load its
shared libraries), skip the browser download and point the UJG at the
system browser:

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --prefix ujg
PLAYWRIGHT_CHROMIUM=$(command -v chromium) devbox run ujg
```

## The cast

| Role                   | Login (password `password`) | Seeded peers           | Vuejectron |
| ---------------------- | --------------------------- | ---------------------- | ---------- |
| **alice** · owner      | alice@acme.example          | bob, kim, acme         | authorized |
| **bob** · collaborator | bob@yoyodyne.example        | alice, dan, acme, yoyo | authorized |
| **kim** · recipient    | kim@encom.example           | alice                  | authorized |
| **dan** · first-timer  | dan@yoyodyne.example        | bob, yoyo              | **never**  |

Bob registers Alice with no grant, Kim has no data from Alice yet, and Dan and
Kim do not know each other. Each of those is where a scenario starts.

## Playing

The panel docks on the right and the role windows tile the rest of the screen.
Each role window keeps its own profile, shows a colored name badge in the
bottom-left corner, and opens Vuejectron, the Authorization UI, and a small
activity-tap tab.

The panel at <http://localhost:7700> shows:

- a card per role, with buttons to focus its window, open its app, Authorization
  UI or WebID, or open a closed role;
- a live timeline, one color per role:
  - **activity**: each role's SAI activity stream;
  - **http**: requests to the auth server, registry, data pods and WebIDs,
    including the redirects between app and Authorization UI;
  - **error**: failures, including RPC errors hidden inside HTTP 200;
  - **system**: windows opening, startup, journey steps and reset progress.

Click a row for its payload. **Reset world** re-seeds everything and reopens the
open roles with fresh profiles; it takes about 30 seconds. `Ctrl-C` closes the
windows; the stack keeps running, so the next start is fast.

## Scenarios

1. [First-time authorization](scenarios/01-first-time-authorization.md): Dan
2. [Share a project](scenarios/02-share-a-project.md): Alice → Kim — **scripted** with `JOURNEY=share-project`
3. [Access request](scenarios/03-access-request.md): Alice asks, Bob approves
4. [Invitation](scenarios/04-invitation.md): Dan invites Kim
5. [Revocation](scenarios/05-revocation.md): Alice revokes Kim, then the app (exploratory; builds on 2)
6. [Browse authorizations](scenarios/06-browse-authorizations.md): read-only

Most scenarios start from a fresh world: use the panel's **Reset world** or
start with `devbox run ujg:reset`.

## Journeys

The UJG can execute a journey instead of just opening the cast:

```bash
JOURNEY=share-project devbox run ujg
STEP_MS=1500 JOURNEY=share-project devbox run ujg   # slower pacing
```

A journey declares its cast; with `JOURNEY` set and `ROLES` unset, the UJG
opens exactly the roles the journey needs. When `ROLES` is set it must include
them. The step log appears in the panel's **system** lane, so the timeline and
the HTTP/activity lanes show what the scripted steps caused.

`share-project` is the executable counterpart of scenario 02: Alice opens a
seeded project in Vuejectron, gives Kim read access to the project and its
inherited tasks, shares, and Kim follows the live update into the same project
without reloading. The journey is deliberately not assertion-based; the
assertions live in `ui/authorization/e2e/vuejectron-share.spec.ts`.

## Options

```bash
ROLES=alice,kim devbox run ujg   # which roles get a window (default alice,bob)
JOURNEY=share-project devbox run ujg   # open the journey's cast and run it
STEP_MS=1500 JOURNEY=share-project devbox run ujg   # slower step pacing
LOGIN=manual devbox run ujg      # use the email/password form instead of the seeded cookie
HEADLESS=1 devbox run ujg        # no visible windows (the panel and CDP still work)
CDP_PORT=9300 devbox run ujg     # drive role windows over CDP (alice 9300, bob 9301, …)
devbox run ujg:reset             # start from a freshly re-seeded world
```

Other environment variables:

| Variable              | Meaning                                                        |
| --------------------- | -------------------------------------------------------------- |
| `PLAYWRIGHT_CHROMIUM` | `executablePath` for every browser (system Chromium override)  |
| `SAI_HOST_IP`         | host where Traefik's `:443` is published (default `127.0.0.1`) |
| `SCREEN=WxH`          | logical screen size when the panel cannot measure it           |
| `INSECURE=1`          | last-resort blanket certificate bypass                         |

The role browsers map `*.docker` to `SAI_HOST_IP` with
`--host-resolver-rules`, so they need neither `/etc/hosts`, `/etc/resolver`,
nor dnsmasq on the host. They accept exactly the dev Traefik certificate by its
SPKI hash, which also lets service workers register without installing the
mkcert CA.

## Relationship to the Playwright e2e suite

Both tools use the same fixture and the same accounts, but they do different
jobs:

|                  | `ui/authorization/e2e` (Playwright) | `ujg/`                                   |
| ---------------- | ----------------------------------- | ---------------------------------------- |
| Purpose          | assertions, CI, published journeys  | exploration and demos                    |
| Browser          | fresh contexts, closed after a test | persistent profiles, one window per role |
| Seeding          | re-seed before every test           | seed on start and on **Reset world**     |
| Run under Dagger | yes (`dagger call playwright`)      | host only                                |
| Multi-actor      | `newActor()` per test               | one long-lived mesh                      |
| Failure signal   | red test                            | timeline `error` lane                    |

They share `ui/authorization/e2e/support.ts` (`ACCOUNT_COOKIES`,
`ACCOUNT_EMAILS`, `AGENT_IDS`, `signIn`, `VUEJECTRON_URL`, `UI_BASE_URL`,
`AUTH_ORIGIN`), `environments/data`, `test/temporal-idle.ts`, and the
`packages/repl/cmd.ts seed-env` seed path. Adding a role or changing a seeded
account cookie should be a change in the support module, not in `cast.json`.

`cast.json` holds only scenario metadata that the e2e suite does not have:
display labels, colors, pods, peers, whether the role starts with Vuejectron
authorized, and a one-line note for the panel.

## How it works

- **`app/main.ts`** runs `docker compose up -d` with `docker-compose.yaml` and
  `compose.override.yaml`, waits for Temporal, Garage, Fuseki, Traefik, auth,
  registry, data, ui, and vuejectron, seeds when the fixture is missing, then
  launches one persistent Chromium per role and serves the panel.
- **`app/lib/stack.ts`** owns the compose invocation, the published-port
  probes, the SPKI pin, and the `seed-env`/Temporal-idle helpers.
- **`app/lib/seed.ts`** drains Temporal, runs `seed-env`, and re-seeds when a
  workflow started after the seed, because that workflow may have written over
  the fixture. A reset also restarts `auth`, `registry`, `data`, `worker`, and
  `id`, because each seed provisions new per-pod storage records.
- **`app/lib/events.ts`** taps each role's HTTP traffic and its
  `/.sai/events` activity stream; the panel renders both lanes.
- **`app/lib/browser.ts`** adds the resolver/SPKI switches and the role badge.
- **`app/lib/journey.ts`** defines the journey context and Playwright helpers;
  **`journeys/`** holds the scripted journeys. `JOURNEY=<id>` runs one after
  the windows open.
- **`compose.override.yaml`** is the only change to the stack: tracing is off,
  Tempo/Grafana/Temporal UI are behind the `observability` profile, Fuseki's JVM
  heap is capped, and dnsmasq does not publish host port 53.

## Known gaps

- Only `share-project` is implemented. The access-request, invitation and
  first-time-authorization journeys from the e2e suite are the next candidates.
- The seed loop duplicates the one in `ui/authorization/e2e/fixtures.ts`. A
  runner-agnostic `packages/test-utils/src/seed-loop.ts` (it takes the seed and
  idle commands as options) would remove the copy and let both call the same
  prepare-once/seed-per-reset path (`packages/repl/cmd.ts -- seed-serve`).
- The UJG is host-only. Running the mesh under Dagger would need the
  Playwright image, a service binding for the panel, and a headless mode; the
  existing e2e `newActor()` already covers the multi-context case in CI.
- The panel's role/pod/peer metadata is hand-written. It is scenario text, so
  it does not belong in the e2e support module, but it will drift from
  `environments/dev/map.json` if pods or peers change.
