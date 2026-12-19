# Linkrove — Agent Guide

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository; it guides other coding agents too. `CLAUDE.md` is a symlink to this file — always edit `AGENTS.md`.

Linkrove is a cross-browser bookmark library app: an Electron desktop shell, a WXT browser extension (add-only capture sensor), and an embedded Evolu relay sync server — built on Effect 4 and Evolu 2 local-first sync. Monorepo managed with Bun workspaces + Turborepo.

## Commands

```bash
bun install                # postinstall runs husky + scripts/fix-sqlite-abi.mjs (rebuilds better-sqlite3 for Electron's ABI)
bun run dev                # all apps via turbo (persistent)
bun run dev:desktop        # desktop app only (no extension browser)
bun run dev:extension      # extension dev browser only (no desktop app)
bun run build              # turbo run build
bun run check-types        # turbo run check-types (tsc --noEmit per package)
bun run test               # turbo run test (vitest per package)
bun run check              # ultracite check (lint)
bun run fix                # ultracite fix (format + autofix)
```

- **Single test file**: `cd` into the package and run `bunx vitest run path/to/file.test.ts` (Effect tests use `@effect/vitest` with `it.effect`).
- **better-sqlite3 ABI**: postinstall leaves better-sqlite3 on Electron's ABI, so suites touching it (server-core sql/capture-store) fail under plain Bun/Node with a NODE_MODULE_VERSION mismatch — run them with `bun run test:electron` (Electron-as-Node; `scripts/test-electron-abi.mjs`).
- **Desktop smoke test**: `cd apps/desktop && bun run smoke` — boots the real app and drives it over CDP :9222; `--keep` leaves it running.
- **Boot forensics**: `apps/desktop/scripts/boot-forensics.ts` — runbook for diagnosing Electron boot hangs (expect `pkill -9` of Electron, sandbox off).
- **Extension dev**: `cd apps/extension && bun run dev` — WXT opens a throwaway Chrome on port 5555; its profile persists at `.wxt/chrome-data` (stale state lives there).
- **CDP debugging**: `REMOTE_DEBUGGING_PORT` passes through turbo `dev` to the Electron main process (see `turbo.json` `passThroughEnv`). Bun's automatic env loading is disabled (`bunfig.toml`).
- **Pre-commit**: husky + lint-staged run `bunx ultracite fix` on staged files.

## Architecture

Data flows one way from browser extensions into the renderer's Evolu owner db; device-to-device sync goes through the Electron main process:

```
Extension (getTree() on connect + onCreated) ──WS 127.0.0.1:49871──> ExtensionGateway (main)
  ──IPC linkrove:sensorBatch──> renderer diff-apply (treeDiff, chunked) ──> Evolu owner db (renderer, OPFS, encrypted)

Evolu owner db <──Evolu RBSR over WSS──> SyncCoordinator gateway :49872 (Electron MAIN; HTTPS/WSS,
  bearer-token + owner-gated, mDNS/Tailscale interface toggles) ──proxy──> embedded Evolu relay
  (127.0.0.1 ephemeral loopback; ciphertext blobs only)
```

- **`apps/desktop`** — Electron app (vite + electron; `electron/main`, `electron/preload`, React renderer in `src/`). Main process: ExtensionGateway (localhost auto-pairing, early sensor buffering, ack routing), SyncCoordinator (peer sync gateway + pairing), embedded Evolu relay, capture cache (`desktop-cache.db` + `captures/` — card covers, favicons, page metadata). Renderer: React UI (`src/features/` — bookmarks, tags, command palette, settings, selection, theme) over the Evolu owner db (`src/evolu/`). IPC contract: preload exposes `window.bookmark`; every channel name lives in one map, `electron/main/ipc-channels.ts` (`IPC_CHANNELS`) — add a channel there only, both sides reference it.
- **`apps/extension`** — WXT extension (entrypoints: `background.ts`, `popup/`). Auto-pairs per profile on localhost (`127.0.0.1:49871`), syncs `browser.bookmarks.getTree()` in 200-op chunks (`SNAPSHOT_CHUNK_SIZE`) when `(ownerId, treeHash)` changes, and sends live `onCreated` bookmark events (with ancestor collections) as `SensorBatch` frames.
- **`packages/schema`** — Evolu schema: tables (`schema.ts`), named queries (`queries.ts`), write builders (`writes.ts`), the `applyWrites` adapter (`apply.ts`), backup export/merge (`backup.ts`), UI row shapes (`bridge.ts`), deterministic ids (`ids.ts`), Evolu node polyfills (`polyfill.ts`). Subpath exports (`@linkrove/schema/queries` etc.), no barrel index.
- **`packages/extension-protocol`** — wire protocol v1 (Effect Schema tagged structs, JSON frames): `ClientHello`, `ServerHello`, `SensorBatch`, `SensorBatchAck`, `Ping`, `Pong`, `PageMetadata`, `parseFrame`/`encodeFrame`; ports `EXTENSION_WS_PORT` 49871 (extension) / `RELAY_PORT` 49872 (peer gateway).
- **`packages/ingest`** — pure add-only `treeDiff` (`@linkrove/ingest/diff`: `parsed` vs `canonical` vs `mappings` → Evolu change-sets applied with `applyWrites`): deduplicates by `urlNormalized` across all canonical rows (live, Archived, and `isDeleted` tombstones), materializes ancestor collections on demand, and is twice-idempotent.
- **`packages/server-core`** — shared Effect layers/services for main: extension gateway, Evolu relay (`evolu-relay.ts`), SyncCoordinator (peer sync, `sync-coordinator.ts`), mDNS/Tailscale discovery + pairing/x509, config, sql (capture cache), capture store, logger.
- **`packages/config`** — shared `tsconfig.base.json` only (every package's tsconfig extends it).

### Key invariants

- **Add-only + URL dedupe + tombstone retention**: `treeDiff` skips already-mapped nodes and any bookmark whose `urlNormalized` matches an existing row (live, Archived, or `isDeleted`), and materializes ancestor collections only when a non-duplicate bookmark under them is added.
- **treeDiff is twice-idempotent over change-sets**: running it again on the just-materialized state emits zero changes (verified in `packages/ingest/src/diff/real-apply.test.ts` and `index.test.ts`).
- **Every Evolu query row is nullable** (remote patches materialize sparse rows) and carries the system columns `ownerId`/`isDeleted`. Narrow at one boundary: `apps/desktop/src/lib/library.ts`.
- **Sync merges per column** (HLC last-writer-wins per `(ownerId, timestamp, table, id, column)`); tables prefixed `_` (`_browserSource`, `_uiPref`) are local-only and never sync.
- **The relay is reconstructible, not regenerable**: deleting `<userData>/evolu-relay.db` is safe (clients repopulate it from local dbs); its queued mail is not, so restart tolerance for Evolu's bare `CREATE TABLE` DDL lives in `evolu-relay.ts` (`tolerateDriver`), never a db wipe. The relay binds strictly to `127.0.0.1` on an ephemeral port; only the authenticated SyncCoordinator gateway listens on :49872.
- **`docs/implementation-notes.md` pins cross-package contracts** (protocol schemas, diff behavior, IPC channels, relay/peer-sync contract). Read it before changing any protocol/schema/sync surface, and update it when contracts change.
- **Domain language**: "collection" never "folder" (ADR 0001), "archived" never "trash/deleted", "bookmark" never "link/entry" — see root `GLOSSARY.md`.
- **Dependency discipline**: `effect` must resolve to a single `^4.0.0` copy repo-wide (`bun pm ls effect`); the Evolu family (`@evolu/common`, `@evolu/react`, `@evolu/web`, `@evolu/react-web`, `@evolu/nodejs`) moves together — check upstream peer ranges before bumping one.
- **`postinstall` runs `scripts/fix-sqlite-abi.mjs`** — keep it working when bumping Electron or better-sqlite3.

## Learning more about Effect

This repository uses the Effect TypeScript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md` **completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the guide doesn't cover, search through the source code in `node_modules/effect/src`.

Effect 4 idioms used throughout: `Effect.gen`, `Effect.fn('name')`, `Context.Service` for services, `Schema.TaggedError` for errors, `Layer.effect`/`Layer.succeed`, `Effect.catchTag`/`catchTags`.

## Evolu

This repository syncs with Evolu 2 (local-first, end-to-end encrypted). The shipped copy inside the installed package is authoritative: read `node_modules/@evolu/common/src/` (JSDoc is the API reference) and the local-first layer in `node_modules/@evolu/common/src/local-first/`. The relay contract lives in `packages/server-core/src/evolu-relay.ts`; the peer gateway in `packages/server-core/src/sync-coordinator.ts`; the renderer bootstrap in `apps/desktop/src/evolu/store.ts`. `scripts/evolu-spike/REPORT.md` is the worked proof (relay + two-client sync + wipe recovery, search benchmarks, Electron gotchas). Measured facts that bit us once are pinned in `docs/implementation-notes.md` ("Evolu facts").

## Lint/quality rules enforced by Ultracite

- **Object keys MUST be alphabetically sorted** (sort-keys); **no barrel-file index re-exports** (use package.json exports maps to concrete files); interface over type for object types; no non-null assertions; no explicit `any` (use `unknown` + narrow); arrow functions; no bitwise except hash code (needs oxlint-disable comment); regex needs `u` flag + named groups; `Effect.log` in Effect code, `console.log` only in Electron main where unavoidable; tests import from `vitest` or `@effect/vitest`.

Run `bunx ultracite fix` before committing (pre-commit runs it on staged files). Most issues are auto-fixable; `bunx ultracite doctor` diagnoses setup. What the linter can't catch — business logic correctness, naming, architecture, edge cases — is on you.

## Agent workflow docs

- **Issue tracker**: local markdown under `.scratch/<feature>/` (`spec.md` + `issues/NN-<slug>.md` with `Status:` lines) — no remote tracker. See `docs/agents/issue-tracker.md`.
- **Triage labels**: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.
- **Domain docs**: root `GLOSSARY.md` + `docs/adr/` (single-context).
- **Desktop UI verification**: `.claude/skills/verify-desktop/` (drive the real app over CDP); **diff-idempotence proof**: `.claude/skills/verify-treediff-idempotence/`.

## CodeGraph

In repositories indexed by CodeGraph (a `.codegraph/` directory exists at the repo root), reach for it BEFORE grep/find or reading files when you need to understand or locate code:

- **MCP tool** (when available): `codegraph_explore` answers most code questions in one call — the relevant symbols' verbatim source plus the call paths between them, including dynamic-dispatch hops grep can't follow. Name a file or symbol in the query to read its current line-numbered source. If it's listed but deferred, load it by name via tool search.
- **Shell** (always works): `codegraph explore "<symbol names or question>"` prints the same output.

If there is no `.codegraph/` directory, skip CodeGraph entirely — indexing is the user's decision.
