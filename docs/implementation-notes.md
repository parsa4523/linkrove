# Implementation notes (phase-0 verifications)

Cohort: `effect@4.0.6` (single copy repo-wide), `@livestore/*@0.5.0`.

## LiveStore 0.5.0 API facts (from node_modules source)

- `makeWorker({ schema, sync?: SyncOptions, syncPayloadSchema? })` from `@livestore/adapter-web/worker`
- `SyncOptions` = `{ backend?, initialSyncOptions?, onSyncError: 'shutdown'|'ignore' (default 'ignore'), onBackendIdMismatch: 'reset'|'shutdown'|'ignore' (default 'reset'), livePull? (default true) }`
- `SyncBackend` = `{ connect, pull, push, ping, isConnected: SubscriptionRef<boolean>, metadata, supports: { pullPageInfoKnown, pullLive } }`
- `pull(cursor: Option<{ eventSequenceNumber, metadata }>, { live? }) => Stream<PullResItem, IsOfflineError | BackendIdMismatchError | UnknownError>`
- `push(batch: LiveStoreEvent.Global.Encoded[]) => Effect<void, IsOfflineError | BackendIdMismatchError | UnknownError | ServerAheadError>` — batch 1–100 events, ascending seqNums.
- `PullResItem = { batch: [{ eventEncoded: {name, args, seqNum, parentSeqNum, clientId, sessionId}, metadata }], pageInfo: NoMore | MoreKnown{remaining} | MoreUnknown }`
- `cursor = Option.none()` = from beginning. `pull({live: true})` = notify-driven live pull stream.
- clientId persists in **localStorage** by default → survives window close/reopen. `makePersistedAdapter({ clientId? })` override exists; `store.clientId` getter exists.
- React 19 compat confirmed (`useStore` uses `React.use`), `store.useSyncStatus()` hook exists.
- Materializer ctx.query is **sync** (`(qb) => TResult`); upsert materializers make re-emission idempotent.
- Effect 4: `Schema.Literals([...])`, `Schema.DateFromString` for synced-event dates (wire string, decoded Date); `Schema.DateFromMillis` for integer dates.
- Commit batches: `store.commit(() => [ EVTS ] )` sync callback, atomic.
- Browser requirements (Electron satisfies): navigator.locks, navigator.storage, crypto.randomUUID, window, sessionStorage.
- `store.storageMode` + `onBootStatus` warning stages for OPFS-fallback banners.
- Devtools plugin is sponsor-gated; attempt wiring, app must work without it.

## Relay persistence contract

- Relay persists `LiveStoreEvent.Global.Encoded` rows in `eventlog_v1{storeId}` — seqNum INTEGER PRIMARY KEY, parentSeqNum INTEGER, name TEXT, args TEXT (JSON), clientId TEXT, sessionId TEXT.
- meta kv: `backendId` get-or-create uuid on first push/pull; helloAck returns it; mismatch → client `onBackendIdMismatch` ('reset' wipes local data; we surface a banner).
- Server contract: validate ascending seqNums > head; single-transaction insert + head bump + notify broadcast; one push at a time per storeId (Effect Semaphore(1)); pulls parallel, LIMIT 500 pages + pageInfo; notify via WS broadcast.
- Auth: relay validates `syncPayload` (pairing token) at connection; exposure tailnet-only via `tailscale serve`.

## Extension protocol decisions

- JSON frames, envelope `v:1`, Effect Schema union `WireMessage`.
- actuator fan-out must skip the origin socket (originClientId), ledger records content-hash + pushedAt; diff skips ledger matches within TTL.
- Echo suppression enforced renderer-side (store lives there); protocol carries `originClientId` for gateway skip.
- IDs: nanoid; deterministic nodeId = fnv-hash of mappingId.
- Effect 4 idioms: Effect.fn/fnUntraced, Context.Service, Schema.TaggedError, Effect.catchTag/catchTags.
- `@livestore/peer-deps` skipped (pins effect 4.0.3 exact — duplicate-effect hazard); peers installed manually at root.
- Vendored docs lack code snippets; canonical examples: `node_modules/@livestore/livestore/docs` + `@livestore/common/src/__tests__/fixture.ts`.
