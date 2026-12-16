#!/usr/bin/env bash
# Runs the native Journey Mesh CLI for the UJG jobs. This is not a runner:
# arguments, output and the exit code are the CLI's own.
#
# The UJG jobs are external mode: start the local stack first (devbox run ujg
# or devbox run ujg:reset), so nothing is provisioned, seeded or stopped here.
# This wrapper only falls back to a system Chromium when needed, refuses an
# existing --output, and loads tsx, which the installed 0.1.0 CLI needs for its
# TypeScript dependencies.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Match the UJG devbox hook: on Linux use a system Chromium when Playwright's
# bundled browser cannot load its shared libraries (for example on NixOS).
if [[ -z "${PLAYWRIGHT_CHROMIUM:-}" ]] && command -v chromium >/dev/null 2>&1; then
  export PLAYWRIGHT_CHROMIUM="$(command -v chromium)"
fi

args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
  if [[ "${args[i]}" == --output && -e "${args[i + 1]:-}" ]]; then
    echo "Output already exists: ${args[i + 1]}; use a fresh --output directory" >&2
    exit 2
  fi
done

node --import tsx node_modules/journey-mesh/bin/journey-mesh.mjs "$@"
