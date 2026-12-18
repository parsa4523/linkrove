# Evolu 2 spike report

Migration spike: Linkrove (Electron, branch `evolu`) from LiveStore 0.5 to Evolu 2. Scratch code and evidence live in `scripts/evolu-spike/` only. 2026-11-20, Apple Silicon Mac, node 26.12.1 (required, gotcha 1), bun 1.4.4 for install, Electron 42.11.18, Evolu 8.29.0 / nodejs 4.6.0 from npm.

## Verdicts

1. Relay + two-client sync + wipe recovery (node): PASS
2. Search benchmark native 200k + wasm 50k: PASS (numbers below)
3. Renderer boot in Electron, OPFS persistence, file:// built page: PASS (file:// needs vite `base: "./"`)

## 1. Relay + sync + wipe recovery (PASS)

Run `./run-sync-proof.sh` from `scripts/evolu-spike/`. Evidence with timestamps: `evidence/01-sync-proof.log`.

- Relay boots `createRelay` on 49873 with the `createSqliteDriver` dep override pinning the db under `/tmp/evolu-spike-relay-data/` without chdir; `GET /health` returns ok.
- A inserts 51 bookmarks and exports its mnemonic; B is a separate process joining via mnemonic import (`Mnemonic.fromUnknown` -> `getOrThrow` -> `mnemonicToOwnerSecret` -> `createAppOwner` as `appOwner` config).
- Sync round trip, A sentinel insert to B seeing it: 137 ms cold join; all 51 rows 5 ms later; zero errors.
- Relay db deleted, relay restarted empty, fresh A/B verify processes run: both see all 51 rows (28 ms to first result from local dbs) and the relay file repopulates to 51 `evolu_message` rows.
- Relay schema: `evolu_message` (ownerId/timestamp/change blobs, 51 rows), `evolu_timestamp` (51), `evolu_usage` (1), `evolu_writeKey` (1). The change column is a blob, so the relay stores ciphertext only.

## 2. Search benchmark (PASS)

`src/bench/bench.ts` subcommands seed/query/export. Method: one warm run, then 7 timed runs of `evolu.loadQuery(q, {cache: false})` (bypasses Evolu's query cache, so the number is a real SQLite round trip through the full pipeline); median reported. `export` writes the plaintext export and times identical SQL with `node:sqlite` to split engine time from pipeline overhead.

Native node (Evolu native SQLite addon), N = 200,001, median of 7:

- LIKE title/url `%token42 %`, 400 hits: 109.0 ms (105-124)
- LIKE `%zebraquartz%`, 1 hit: 94.5 ms (94-99)
- prefix LIKE on indexed url, 100 hits: 83.7 ms (82-85)
- ordered page limit 50: 81.2 ms (81-83)

Raw engine on the plaintext export, same corpus: like-mid 48.6 ms, like-rare 42.1 ms, prefix 27.7 ms, page 20.2 ms. The Evolu pipeline adds about 60 ms at this N; the fixed pipeline floor is about 5 ms (measured at 10k corpus).

Wasm renderer (sqlite-wasm over OPFS inside the Evolu worker, driven through the real React app in Electron), N = 50,000, median of 5: like-mid 33.4 ms (100 hits), like-rare full scan 22.3 ms (0 hits). Wasm scan rate is about 0.45 ms per 1k rows versus native 0.47 ms per 1k rows. Seeding: 200k rows in 94 s native, 50k in 17.8 s wasm. Native and wasm numbers are never mixed.

Search conclusion: substring search over 200k rows costs about 0.1 s end to end. A 200k-bookmark corpus is usable without FTS. FTS5 is unavailable in Evolu's builds, so search stays SQL LIKE plus indexes until corpus growth demands a local-only table or in-memory index.

## 3. Renderer boot in Electron (PASS)

Harness `renderer/electron-main.mjs` sets a fresh temp `userData`, polls a `data-status` DOM element, captures every console message into `evidence/`. App `renderer/src/app.tsx` mirrors `examples/react-electron` (createEvoluDeps plus createRun from @evolu/web, createEvoluBinding from @evolu/react, createEvoluApp with InstantStart and createFirstAppOwner).

```bash
cd apps/desktop
EVOLU_SPIKE_RENDERER_URL=http://127.0.0.1:51999/ EVOLU_SPIKE_TAG=03-dev-run2 \
  EVOLU_SPIKE_USER_DATA=/tmp/evolu-spike-electron-dev \
  bunx electron ../../scripts/evolu-spike/renderer/electron-main.mjs
EVOLU_SPIKE_TAG=03-file-run2 EVOLU_SPIKE_USER_DATA=/tmp/evolu-spike-electron-file \
  bunx electron ../../scripts/evolu-spike/renderer/electron-main.mjs
```

- Dev: Evolu boots, workers spawn under Vite, probe row inserted and rendered via useQueries; Suspense to READY in about 1 s.
- Restart with the same userData reads the same probe row back (row count 1, no duplicate), dev and file:// both. OPFS persistence proven.
- Built page via file://: default vite build is blank (absolute `/assets/...` resolves to the filesystem root). With `base: "./"` it boots Evolu, spawns Shared.worker and Db.worker, loads the 720 KB wasm asset, persists across restart, reports READY. No console errors in any passing run.

## Gotchas for the migration

1. Evolu's npm tip needs `Map.prototype.getOrInsertComputed`. Repo node 24.22 crashes the relay (`getOrInsertComputed is not a function`); Electron 42's embedded node 24.19 lacks it too, so the relay cannot host in Electron main today. Node 26.12.1 works. Electron's renderer is Chrome 148 and has it.
2. `createEvoluDeps` exports from `@evolu/common/local-first`, not the main entry; `Mnemonic` lives in the main entry and its `fromUnknown` returns a Result to unwrap with `getOrThrow`.
3. Hand-wired node client needs `installPolyfills()`, `consoleStoreOutputEntry`, a lock manager (testCreateLockManager works in-process), in-memory channels, and startDbWorker plus initSharedWorker under `createRun`. Missing `consoleStoreOutputEntry` panics the shared worker (`Cannot read properties of undefined (reading 'subscribe')`).
4. `@evolu/nodejs` has no subpath export for `loadNativeSqlite`; deep-import `dist/src/NativeSqlite.js` by file URL next to `require.resolve()`. The override pattern pins dbs under `userData` without chdir.
5. `createRelay` binds all interfaces (no host option); gate via firewall or proxy. `isOwnerWithinQuota` is required config; use `() => true` privately.
6. file:// renderer builds need vite `base: "./"`. vite-plugin-electron sets it; plain vite builds must set it themselves.
7. `loadQuery` caches. Benchmark with `loadQuery(q, {cache: false})`.
8. React StrictMode double-runs effects in dev; guard boot-time insert loops or dev doubles the seed.
9. No unique indexes and no FTS5 in Evolu's sqlite builds. Indexes come from the `indexes` config at app creation. `maxMutationSize` caps one insert; NonEmptyTrimmedString1000 columns worked well for bookmarks. The client db is encrypted at rest and `exportDatabase()` is the plaintext escape hatch.
10. Bulk imports run at 2-10k rows/s through the mutation pipeline; a 200k initial import takes about 90 s.
11. Bundle `@evolu/nodejs` as external so its native SQLite addon loads from the package.
