# User journey graph (UJG)

Play the seeded SAI world as Alice, Bob, Kim, or Dan, each in an isolated browser
window, and watch what happens as they authorize apps, share, request access,
invite, and revoke.

The UJG runs against **this checkout**: the local compose stack, the
local `packages/*` build, and the local `environments/data` seed. You can play
by hand in the role windows, or run a modeled Journey Mesh job against the same
running stack. It is not a test suite:

- one persistent Chromium profile per role (separate cookies, storage, service
  workers, and IndexedDB);
- a panel at <http://localhost:7700> with the cast, a live timeline of SAI
  activities, HTTP requests, errors, and system events, plus a **Reset world**
  button;
- optional CDP ports so a script can drive the same windows you are looking at;
- Journey Mesh jobs under `ujg/jobs/` that drive their own browsers against the
  running stack.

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

# or run a modeled journey (Journey Mesh) against the running stack
npm --prefix ujg run validate    # preflight only, starts nothing
npm --prefix ujg run verify      # run jobs/bob-app-grant (stack running, fresh seed)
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
bottom-left corner, and opens Vuejectron in a single tab. The Authorization UI
tab opens on demand from the panel, and the panel's process reads the activity
stream directly with the role's account cookie, so no extra tabs open.

The panel at <http://localhost:7700> shows:

- a card per role, with buttons to focus its window, open its app, Authorization
  UI or WebID, or open a closed role;
- a live timeline, one color per role:
  - **activity**: each role's SAI activity stream;
  - **http**: requests to the auth server, registry, data pods and WebIDs,
    including the redirects between app and Authorization UI;
  - **error**: failures, including RPC errors hidden inside HTTP 200;
  - **system**: windows opening, startup and reset progress.

Click a row for its payload. **Reset world** re-seeds everything and reopens the
open roles with fresh profiles; it takes about 30 seconds. `Ctrl-C` closes the
windows; the stack keeps running, so the next start is fast.

## Scenarios

1. [First-time authorization](scenarios/01-first-time-authorization.md): Dan
2. [Share a project](scenarios/02-share-a-project.md): Alice → Kim
3. [Access request](scenarios/03-access-request.md): Alice asks, Bob approves
4. [Invitation](scenarios/04-invitation.md): Dan invites Kim
5. [Revocation](scenarios/05-revocation.md): Alice revokes Kim, then the app (exploratory; builds on 2)
6. [Browse authorizations](scenarios/06-browse-authorizations.md): read-only

Most scenarios start from a fresh world: use the panel's **Reset world** or
start with `devbox run ujg:reset`.

## Journey Mesh

Modeled journeys are UJG documents executed by Journey Mesh through `journey-mesh`. The job lives in `jobs/bob-app-grant/`:

- `bob-app-grant.mesh.yaml` — suite configuration (external mode: no services,
  no Docker provisioning, no seeding);
- `bob-app-grant.ujg.yamlld` and `model/` — the UJG model: graph, scenario,
  localization, locators, modalities, state/command observations, operability;
- `../sai-web-client.ts` — the SAI web client plugin (same binding as the
  playground's `@sai-playground/vendor-sai/web/plugin`);
- `../ujg-web-executor.ts` — the Playwright executor wrapper: it drives the
  open UJG role windows over CDP when available, so the journey is visible in
  those windows and its traffic shows up in the panel timeline.

The job drives Bob through Vuejectron sign-in and opens his seeded projects
(`Neon`, `Glitch`). The UJG cast already holds the seeded account session
cookie (quick login), so **Login** goes straight to the authorization UI consent
screen; the executor seeds the same account cookie in its fallback browser. It
expects the local UJG stack to be **already running and freshly seeded**; it
never starts, resets or stops the stack. Start the stack in one terminal with
`devbox run ujg` (use **Reset world** in the panel, or `devbox run ujg:reset`,
for a fresh seed), then run the job in another.

`devbox run ujg` / `devbox run ujg:reset` (and the root `npm run ujg*` scripts)
expose each role window on a CDP port (`CDP_PORT`, default `9300`; alice 9300,
bob 9301, kim 9302, dan 9303). The mesh executor connects to Bob's window and
performs the steps there, so you see the clicks and typing in the role window
and the HTTP/activity lanes light up in the panel.

While it runs, each operation also prints the concrete element it waits for or
clicks, for example:

```text
[bob] click button "Login" — Start login
[bob] wait for button "Cancel" — Bob can confirm application consent
```

In the role window the control being checked or clicked is outlined with
Playwright's `Locator.highlight()`, disposed after the step: **blue** while
verifying a state's presence (default `#4dabf7`, override `UJG_CHECK_COLOR`)
and **yellow** right before clicking a transition (default `#ffd43b`, override
`UJG_CLICK_COLOR`). Set `UJG_ACTION_LOG=0` to silence the action log; for raw
Playwright API traces use `DEBUG=pw:api npm --prefix ujg run verify`. If a role window is not open
or CDP is unreachable, that actor falls back to the executor's own Playwright
browser (`HEADLESS=0` shows it); `UJG_CDP_PORT` overrides the CDP base port when
the UJG was started with a different `CDP_PORT`. `ROLES` must include Bob
(the default `alice,bob` does).

```bash
npm --prefix ujg ci              # installs journey-mesh and its plugins
npm --prefix ujg run validate    # preflight: model and bindings, no browser
npm --prefix ujg run verify      # runs jobs/bob-app-grant (800 ms between steps)
STEP_MS=1500 npm --prefix ujg run verify   # slower pacing
STEP_MS=0 npm --prefix ujg run verify      # no pacing

# or through devbox / root scripts
devbox run ujg:validate
devbox run ujg:verify
devbox run ujg:mesh -- test jobs/bob-app-grant/bob-app-grant.mesh.yaml --output jobs/bob-app-grant/out/run2
```

The run writes its native run record and report model under
`ujg/jobs/bob-app-grant/out/bob-app-grant/`; `verify` replaces that previous
run's output directory, while direct `mesh` invocations refuse an existing
`--output` directory. `STEP_MS` controls the pause after every state check and
transition (default `800` ms, `0` disables). `HEADLESS=0` shows the browser;
`PLAYWRIGHT_CHROMIUM` points the executor at a system Chromium when Playwright's
bundled one cannot start (the mesh wrapper falls back to `chromium` on `PATH`).

The imperative `JOURNEY=share-project` script was replaced by Journey Mesh; the
share live-update flow is covered by `ui/authorization/e2e/vuejectron-share.spec.ts`.

## Options

```bash
ROLES=alice,kim devbox run ujg   # which roles get a window (default alice,bob)
LOGIN=manual devbox run ujg      # use the email/password form instead of the seeded cookie
HEADLESS=1 devbox run ujg        # no visible windows (the panel and CDP still work)
CDP_PORT=9400 devbox run ujg     # CDP base port (default 9300: alice 9300, bob 9301, …; 0 disables)
devbox run ujg:reset             # start from a freshly re-seeded world
```

Other environment variables:

| Variable              | Meaning                                                          |
| --------------------- | ---------------------------------------------------------------- |
| `PLAYWRIGHT_CHROMIUM` | `executablePath` for every browser (system Chromium override)    |
| `SAI_HOST_IP`         | host where Traefik's `:443` is published (default `127.0.0.1`)   |
| `SCREEN=WxH`          | logical screen size when the panel cannot measure it             |
| `INSECURE=1`          | last-resort blanket certificate bypass                           |
| `UJG_CDP_PORT`        | CDP base port the mesh job looks for (default `9300`)            |
| `STEP_MS`             | Pause after every mesh state check/transition (default `800` ms) |
| `UJG_ACTION_LOG`      | `0` silences the executor's per-step action log (default on)     |
| `UJG_CHECK_COLOR`     | Presence-check highlight colour (default `#4dabf7`)              |
| `UJG_CLICK_COLOR`     | Click highlight colour (default `#ffd43b`)                       |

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
- **`jobs/`** holds Journey Mesh jobs, their UJG model documents and the
  UJG-specific web client/executor plugins; **`scripts/mesh.sh`** wraps the
  native `journey-mesh` CLI for them.
- **`compose.override.yaml`** is the only change to the stack: tracing is off,
  Tempo/Grafana/Temporal UI are behind the `observability` profile, Fuseki's JVM
  heap is capped, and dnsmasq does not publish host port 53.

## Known gaps

- Only `bob-app-grant` is modeled for Journey Mesh. The share-project,
  access-request, invitation and first-time-authorization journeys from the e2e
  suite are the next candidates.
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
