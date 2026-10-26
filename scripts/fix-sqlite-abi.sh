#!/usr/bin/env bash
# better-sqlite3 must match Electron's Node ABI (desktop main + relay both run
# under Electron's runtime). bun install restores the node-ABI prebuild by default.
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET="$(node -p "require('./apps/desktop/node_modules/electron/package.json').version" 2>/dev/null || echo '')"
DIR="$(find node_modules/.bun -maxdepth 1 -name 'better-sqlite3@*' | head -1)"
cd "$DIR/node_modules/better-sqlite3"
bunx prebuild-install --runtime electron --target "$TARGET" --arch "$(uname -m)"
echo "better-sqlite3 rebuilt for electron@$TARGET"
