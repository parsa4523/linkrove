#!/bin/bash
# Run better-sqlite3-touching vitest suites under Electron's Node runtime.
# postinstall (fix-sqlite-abi.sh) rebuilds better-sqlite3 for Electron's ABI
# (NODE_MODULE_VERSION 146), so those suites fail under Bun/Node (ABI 137).
# Electron-as-Node shares the runtime the binary was built for.
# Usage: scripts/test-electron-abi.sh [package-dir ...] (default: both).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

ELECTRON="$ROOT/apps/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [[ ! -x "$ELECTRON" ]]; then
  echo "Electron binary not found (run bun install first)" >&2
  exit 1
fi
export ELECTRON_RUN_AS_NODE=1

fail=0
for pkg in ${*:-packages/ingest packages/server-core}; do
  echo "== $pkg =="
  (cd "$ROOT/$pkg" && "$ELECTRON" "$ROOT/node_modules/.bin/vitest" run) || fail=1
done
exit $fail
