# Linkrove

Cross-browser bookmark sync: an Electron desktop shell, a WXT browser extension (sensor + actuator), and an embedded relay sync server — built on Effect 4 and Evolu 2 local-first sync. Bun workspaces + Turborepo monorepo.

See [AGENTS.md](AGENTS.md) for architecture, invariants, and commands.

## Commands

```bash
bun install                # postinstall fixes better-sqlite3 ABI for Electron
bun run dev                # all apps via turbo (persistent)
bun run dev:desktop        # desktop app only (no extension browser)
bun run dev:extension      # extension dev browser only (no desktop app)
bun run build              # turbo run build
bun run check-types        # tsc --noEmit per package
bun run test               # vitest per package
bun run check              # ultracite check (lint)
bun run fix                # ultracite fix (format + autofix)
```

## Project structure

- `apps/desktop` — the Electron app (main process, preload, React renderer)
- `apps/extension` — the WXT browser extension
- `packages/schema` — Evolu schema, queries, write builders
- `packages/extension-protocol` — wire protocol v1 between app and extension
- `packages/ingest` — browser bookmark parsers + treeDiff
- `packages/server-core` — shared Effect layers/services for the main process

## Environment (Varlock)

Each app owns its env schema in `.env.schema`; Varlock generates `src/env.ts`. Run `bun run env:generate` in the app after changing a schema. Bun's automatic env loading is disabled in `bunfig.toml`; run standalone tools from the owning app directory so they pick up that app's schema.
