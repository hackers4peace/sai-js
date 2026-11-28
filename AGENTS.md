## Documentation

Always read the nearest README.md before working on a code area:

- `packages/<name>/README.md`
- `ui/authorization/README.md`
- `docs/website/README.md`
- root `README.md` when no nearer file applies

Read the README first, then use CodeGraph for symbols and call paths. Source and tests remain authoritative. Keep the README current when behavior changes, including its Known gaps section. Put design notes, architecture explanations, and known gaps there. Avoid adding long explanatory comments to source files.

## Validation

Node.js 26 and npm 11.20.0 are required.

- Package tests: `npx vitest run packages/<name>/test` when the package has tests. Start with the affected package. Root `npm test` runs every package test serially through turbo.
- Typecheck: `npm run typecheck`. It covers utils, lws-auth, data-model, application, authorization-agent, api-messages, test-utils, and repl. It does not cover components or the UI.
- Components: `npx tsc --noEmit -p packages/components/tsconfig.json`.
- UI: `cd ui/authorization && npx vue-tsc --noEmit`.
- Lint and format: `npm run check`.
- Integration suite: `/test` through Devbox. Read the `dagger` skill for the Dagger commands, Tempo endpoint, and debugger proxy workflow.

Not every package has unit tests. `api-messages` has none, the UI uses Playwright, and `components` tests live under `packages/components/test`.

## Git

Only the user can stage, unstage, or commit. The agent may use these read commands: `git status`, `git diff`, `git log`, `git show`, `git blame`, `git branch --show-current`.

Do not run commands that change the worktree or history: `checkout`, `restore`, `reset`, `stash`, `clean`, `switch`, `commit`. Ask the user.

When the user explicitly asks for Git writes, use the GitButler skill.

## Local environment

Test fixtures live in `/environments/data`. Development URL mappings are in `/environments/dev/map.json`.

For local services, see the root README: `make cert-install`, `make up`, `devbox run seed`.

## Skills

- `dagger` (`.agents/skills/dagger/SKILL.md`, `/skill:dagger`): run the Dagger suite and attach the debugger proxy.
- `gitbutler`: use it only when the user explicitly asks for Git writes.

<!-- CODEGRAPH_START -->

## CodeGraph

When `.codegraph/` exists at the repo root, use CodeGraph for symbol and flow questions. Read the nearest README first.

- Use `codegraph_explore` when available. It returns related source and call paths, including dynamic dispatch. Name a file or symbol to read its current source.
- If the tool is listed but deferred, load it by name.
- `codegraph explore "<symbols or question>"` works from the shell.
- Skip CodeGraph when there is no `.codegraph/` directory. Indexing is the user's decision.

<!-- CODEGRAPH_END -->

<!-- OPENWIKI:START -->

## OpenWiki

This repository has a generated `openwiki/` evidence index. It is optional just-in-time context, not required startup reading.

- Do not enumerate, preload, or search wikis at task start. Use retrieval when the user asks for it, when unfamiliar architecture or dependency behavior materially affects the task, or when source inspection leaves an important uncertainty. Stop once the question is grounded.
- When those conditions apply and OpenWiki retrieval tools are available, use `openwiki_search` for just-in-time context and `openwiki_read` for the relevant complete sections. If search returns `workspace_required`, ask which listed workspace to use and retry with its ID.
- Use `openwiki_list_workspaces` or `openwiki_list_wikis` when workspace membership itself needs to be discovered.
- If the retrieval tools are unavailable, read `openwiki/quickstart.md` and follow its links to the relevant pages.
- Treat source code and tests as authoritative. A brief's unknowns and review items are verification gaps, not automatic requirements.
- Prefer the narrowest quiet validation that proves the changed behavior. Preserve complete failure output.

Use the repository's documented maintenance process to refresh generated pages after source changes. Check its configuration and completed runs before relying on automatic updates. Do not hand-edit generated OpenWiki pages unless explicitly asked; prefer updating source code/docs and letting OpenWiki regenerate.

<!-- OPENWIKI:END -->
