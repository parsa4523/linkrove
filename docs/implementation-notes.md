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

## Pinned cross-package contracts (all agents must honor)

### @bookmark/extension-protocol (implemented)

- `PROTOCOL_VERSION = 1`, `EXTENSION_WS_PORT = 49871`, `RELAY_PORT = 49872`
- Message schemas (Schema.TaggedStruct, all with `v: Schema.Literal(1)`): ClientHello, ServerHello, PairRequest, PairAccepted, PairRejected, SensorBatch, SensorBatchAck, ReplayRequest, ActuatorBatch, OpAck, Ping, Pong. `WireMessageUnion` + `WireMessage` type; `parseFrame(json)`, `encodeFrame(msg)`, `contentHashKey(title, url)`, `remoteStateHashKey(title, url, parentExternalId)`, `SUPPRESSION_TTL_MS = 10_000`.
- SensorOp tags: created/updated/moved/removed (externalId, parentExternalId nullable, index, title, url nullable, happenedAt ISO string). ActuatorOp tags: create/update/move/remove with opId. `update` carries required `url: string | null` (null = leave url untouched, collection renames; lockstep monorepo — old extension builds drop such frames). `create` with `url: null` = collection (see docs/adr/0001-rename-folder-to-collection.md).

### @bookmark/ingest (agent: ingest)

- `@bookmark/ingest/diff`: `treeDiff(input: { parsed: ParsedNode[]; canonical: CanonicalNode[]; mappings: MappingRow[]; ledger: LedgerEntry[]; now: Date; browser; profile; delta? }): { commits: Array<LiveStoreEvent.Input>; suppressedCount: number }`
  - imports `events` from `@bookmark/schema/livestore/events` and returns committed-ready inputs (use `events.nodeUpserted({...})` etc; return those instances in `commits`). add @bookmark/schema dep.
  - `ParsedNode`: { externalId, parentExternalId: string|null, index, title, url: string|null, kind: 'bookmark'|'collection'|'separator', dateAdded?: number, parentUnspecified?: boolean }
  - `CanonicalNode`: { id, parentId: string|null, kind, title, url: string|null, orderKey, deletedAt: Date|null } (rows from nodes table)
  - `MappingRow`: { id (mappingId), nodeId, lastSeenAt: Date, lastPushedAt: Date|null, lastPushedHash: string|null, removedAt: Date|null }
  - `LedgerEntry`: { browser, profile, hash (contentHashKey), pushedAt: Date }
  - Behavior: new external node -> mintNodeId(mappingId) + mappingUpserted (seeded with `remoteStateHashKey` of the parsed state) + nodeUpserted; content change -> nodeUpserted + mappingUpserted hash refresh; parent/order change -> nodeMoved (orderKey via generateKeyBetween neighbors among canonical siblings by parsed index) + hash refresh; missing -> nodeTrashed unless ledger explains (hash match within TTL or mapping removedAt set); idempotency: running twice emits zero events the second time.
  - **Three-way conflict rule (phase 4)**: `lastPushedHash` stores the last known REMOTE state (`remoteStateHashKey` = `title url parentExternalId`; position excluded by design). Seeded at mint, refreshed on accept, committed by OpAck handling on the push path. A source report equal to the stored hash while the canonical row differs = stale echo → suppressed (desktop wins). A report differing from both = real browser-side edit → accepted (last-writer-wins) + hash refresh. In-flight update echoes are suppressed via the in-memory echo ledger (recorded at push time with the remote-state hash).
  - Delta `updated` ops set `parentUnspecified` (no parent field on the wire): the canonical parent is kept and such nodes are never repositioned (prevents root-move reverts).
- `@bookmark/ingest/parsers`: `parseChromium(filePath): Promise<ParsedNode[]>` (walk roots.{bookmark_bar,other,synced}; md5 checksum advisory per bookmark_codec.cc via checksumFile()), `parseFirefox(profileDir): Promise<ParsedNode[]>` (copy places.sqlite+wal+shm to temp, better-sqlite3 readonly, moz_bookmarks join moz_places; type 1=bookmark 2=folder 3=separator; guid=externalId), `parseSafari(plistPath): Promise<ParsedNode[]>` (spawn `plutil -convert json -o -`; WebBookmarkType 1=leaf? use WebBookmarkType 'WebBookmarkTypeLeaf'/'WebBookmarkTypeList'; WebBookmarkGUID externalId; WebBookmarkDateAdded epoch). All pure-ish: read files, no writes outside temp.
- `@bookmark/ingest/registry`: `listBrowserSources(): BrowserSource[]` for macOS (Chrome/Chromium/Brave/Edge/Arc/Vivaldi via ~/Library/Application Support/<name>/<profile>/Bookmarks + profiles from Local State or dir glob; Firefox via ~/Library/Application Support/Firefox/Profiles + profiles.ini; Safari ~/Library/Safari/Bookmarks.plist). BrowserSource: { id: sourceId (`browser:profile`), browser, profile, bookmarkPath, kind: 'chromium'|'firefox'|'safari' }.

### @bookmark/sync (agent: sync)

- `@bookmark/sync/protocol`: Effect Schema frames: Hello{storeId, clientId, token} HelloAck{backendId, head} PushBatch{events: EncodedEvent[]} PushAck{head, backendId} PullRequest{cursor: number|null} PullBatch{events, hasMore} Notify{head} SyncPing{t} SyncPong{t}; encode/decode helpers like extension-protocol. EncodedEvent = { name, args, seqNum, parentSeqNum, clientId, sessionId } (matches LiveStoreEvent.Global.Encoded).
- `@bookmark/sync/client`: `makeBookmarkSyncBackend(args: { url: string }): SyncBackendConstructor<string>` (payload = pairing token, arrives as args.payload). Implements @livestore/common SyncBackend fully (connect/pull/push/ping/isConnected SubscriptionRef/metadata/supports{pullPageInfoKnown: true, pullLive: true}). Pull: Option.none() cursor = from 0; uses Notify to drive live pulls; reconnect Schedule.exponential('500 millis') with jitter, reset on success. Push errors: ServerAheadError when server reports ahead. Worker-safe (no node imports).
- `@bookmark/sync/server`: `makeSyncServer(args: { wss: WebSocketServer-like, db: SqliteDriver, getToken: (hello) => boolean, broadcast: (storeId, frame) => void })` — or a class managing its own `ws` WebSocketServer on port; per-storeId Semaphore(1) push serialization; validate ascending seqNums > head; single-transaction insert into `eventlog_v1_` + storeId table + head bump in meta kv + Notify broadcast; pulls parallel LIMIT 500 pages with hasMore; backendId = uuid persisted in meta kv on first creation. SqliteDriver minimal interface: { prepare(sql), run, all, transaction } — type-only import of better-sqlite3 types (devDep @types/better-sqlite3); caller supplies the Database.

### IPC bridge channels (agent: desktop-main defines; renderer consumes)

- main -> renderer via preload `onX` handlers:
  - `bookmark:sourceSnapshot` { sourceId, browser, profile, nodes: ParsedNode[], parsedAt: string }
  - `bookmark:sensorBatch` SensorBatch (forwarded from extension socket)
  - `bookmark:opAck` OpAck (forwarded from extension socket)
  - `bookmark:extensionStatus` { connected: number } (paired extension socket count)
- renderer -> main via preload `invoke`:
  - `sendSensorBatchAck(ack: SensorBatchAck)`
  - `sendActuatorBatch(batch: ActuatorBatch)`
  - `requestReingest(sourceId: string)`
  - `getConfig(): { deviceName, hasPairingToken, extensionPort, relayEnabled, relayPort }`
  - `rotatePairingToken(): string`
  - `setThemeSource(theme: 'dark' | 'light' | 'system')` — pins Electron `nativeTheme.themeSource` to the in-app theme so macOS vibrancy materials (sidebar blur) follow the app theme, not the OS. Ignored on payloads outside the union; stub resolves in plain-browser dev.
  - `fetchPageMetadata(url): Promise<PageMetadata | null>` — full page metadata `{ title, description, image, logo }` (all nullable strings; payload type `PageMetadata` in `@bookmark/extension-protocol`). Extracted in main via metascraper (`metascraper-description/image/logo-favicon({ google: false })/title` — Google favicon API disabled: bookmarked domains must not leak to google.com). Persisted in relay.db `page_metadata` (url PK; 7-day TTL, lazy expiry; negative all-null rows cached so bot-walled sites stop refetch storms). `null` only on invalid input; valid URLs always resolve a (possibly all-null) PageMetadata. SQLite errors degrade to fetch-without-persistence.
- Preload exposes `window.bookmark` typed API. ExtensionGateway (main): pairing (token file), fan-out sensorBatch -> all renderer windows + store to replay buffer (keep last 500 batches per client), actuatorBatch -> sockets except originClientId, acks flow back.

### Renderer (agent: desktop-renderer)

- apps/desktop/src/livestore/{livestore.worker.ts,store.ts}: makeWorker({schema, sync: {backend: makeBookmarkSyncBackend({url})}}) — url from config via preload getConfig() (build ws://127.0.0.1:49872 when relayEnabled). makePersistedAdapter({storage:{type:'opfs'}, worker: LiveStoreWorker, sharedWorker: LiveStoreSharedWorker}). useStore({storeId: 'bookmarks', schema, adapter, batchUpdates: unstable_batchedUpdates}).
- Root: StoreRegistry + StoreRegistryProvider + Suspense + ErrorBoundary.
- diff-apply: consumes bookmark:sourceSnapshot -> treeDiff -> store.commit chunked (<=200/commit); consumes bookmark:sensorBatch -> same pipeline -> sendSensorBatchAck. Actuator: subscribe bookmarks.tree + mappings.all -> build ActuatorBatch ops (create/update/move/remove) excluding originClientId-authored changes (echo ledger via mappingPushed events + contentHashKey TTL) -> sendActuatorBatch; record OpAck -> mappingPushed commits.
- Feature UI minimal but functional: list (virtualized via @tanstack/react-virtual), add bookmark form, settings panel (sources status, sync status via store.useSyncStatus(), pairing token display/rotate).

### Lint/quality rules for ALL agents

- ultracite/oxlint enforced: **object keys MUST be alphabetically sorted** (sort-keys), no barrel-file index re-exports (use package.json exports map to concrete files), interface over type for object types, no non-null assertions, no explicit any (unknown + narrow), arrow functions, no bitwise EXCEPT hash code (add oxlint-disable-next-line comment), regex needs u flag + named groups, no console.log in production code (Effect.log in Effect code; console.log only in electron main entry where unavoidable), tests import { describe, expect, it } from 'vitest' (or { expect, it } from '@effect/vitest' for Effect tests with it.effect).
- Effect 4 idioms: Effect.gen, Effect.fn('name')(function* named(){}), Context.Service for services, Schema.TaggedError for errors, Layer.effect/Layer.succeed. Read node_modules/effect/AGENTS.md before writing Effect code.
- Run `bunx ultracite fix <files>` + `tsc --noEmit` + `vitest run` in your package until green. Do NOT touch other packages except deps in package.json.

## Integration notes (from agent reports)

- ingest treeDiff: TreeDiffInput requires browser+profile; commits are LiveStoreEvent.Input.Decoded[]; types importable from "@bookmark/ingest/diff" (no ./types export).
- PHASE-4 ITEM: sensor-path diff uses mapping prefix `${browserClientId}:extension:` while snapshot path mints `${browser}:${profile}:` — gateway must link browserClientId -> (browser, profileAlias) so sensor batches map to the same mapping ids as file-watch ingest; else double ingestion of the same node (echo-ledger suppression is the only guard).
- Renderer: sync URL passed to worker via query param on worker script URL (factory worker form); vite worker format 'es' required (leader worker uses TLA).
- store.commit generic needs Input.ForSchema<typeof schema> — renderer casts Decoded inputs (runtime-safe, values are v1.* events).

## Phase 4: editing, collections, move/reorder, two-way push (implemented)

- **Schema**: `v1.nodeRenamed { happenedAt, nodeId, title, url: string|null }` — narrow edit event; materializer touches only title/url/urlNormalized/updatedAt (never orderKey/parentId/provenance). Bookmarks always send the current url (null would null it); collections send null. `@bookmark/schema/order` exports `appendOrderKey(siblingKeys)` / `orderKeyBetween(prev, next)` wrapping `generateKeyBetween`. Queries: `bookmarks.byId(nodeId)`, `bookmarks.allIncludingTrashed()` (recursive subtree restore).
- **Collection trash/restore**: one atomic commit of nodeTrashed/nodeRestored for the collection + every descendant (`descendantIdsOf` in move-rules.ts). `nodeMoved` clears deletedAt → UI must refuse moving trashed rows (trash view offers restore only).
- **Desktop push engine** (`apps/desktop/src/lib/actuator.ts` + `actuator-ops.ts`): `pushNodes(store, target, nodeIds)` (create/update/move/remove per mapping+hash state; unmapped ancestor collections emitted first), `pushCollectionOrder(store, target, collectionId)` (whole-collection resequencing, self-correcting), `reconcileBrowsers(store, target)` (creates for unmapped + updates/moves for hash divergence — durable safety net), `flushUnackedBatches()` (re-sent on `extensionStatus` 0→>0). Ack handling commits `mappingUpserted` per kind (create/update/move → hash; remove → removedAt) and schedules one deferred follow-up reconcile after create acks (children pushed before a collection was mapped land at the bookmark bar; the follow-up relocates them). Creates record contentHashKey echoes; updates/moves record remoteStateHashKey echoes.
- **Push gating**: only `browser_sources` rows with `profile === SENSOR_PROFILE` ("extension", exported from `apps/desktop/src/lib/diff-apply.ts`) and `enabled` — file sources never receive actuator batches.
- **Known gaps (documented)**: children created into a not-yet-mapped collection land at the bookmark bar until the follow-up reconcile (needs one extra ack round-trip); root-parent position moves are not expressible on the wire (append semantics only); restore of a browser-deleted node is healed by reconcile treating the removed mapping as unmapped → re-create, not by an explicit restore push; reorder of file-source rows can be re-churned by a full re-scan until a push lands (position excluded from the hash by design).
- **DnD**: classic dnd-kit stack (`@dnd-kit/core@^6.3.1` + `@dnd-kit/sortable@^10.0.0` + `@dnd-kit/utilities@^3.2.2`; NOT the 0.x @dnd-kit/react rewrite). One `BookmarkDndContext` (`apps/desktop/src/features/bookmarks/dnd-context.tsx`) spans sidebar tree + masonry grid. PointerSensor `{ distance: 8 }` (clicks still open links) + KeyboardSensor with `sortableKeyboardCoordinates` (Space lifts/arrows move/Space commits/Escape cancels; keyboard drop on a collection card defaults to "into"). Collision: `pointerWithin` with `closestCenter` fallback; `MeasuringStrategy.Always`. Guard + order-key math is pinned to `move-rules.ts` (`planMove`/`planReorder`/`collectionCardZone`/`reorderIntentFromIndexes`); App commits the plan as `v1.nodeMoved`. Tree rows are pointer-only droppables (`collection:<id>` ids, root = `collection:root`); keyboard move-to-collection goes through MoveToDialog (documented gap). Collection cards use the 30/40/30 zone rule (outer bands reorder, middle band moves into). The card wall is a JS flow masonry (`wall-layout.ts`: `layoutWall` greedy shortest-column over one ordered id array, 14px gaps, column count from container width at the former sm/lg/2xl breakpoints, trashed rows occupying slots but excluded from sortable ids). Slots are absolutely positioned `motion.div`s that spring between slots; the dragged card hides via CSS opacity (`.wall-slot.slot-hidden`, `index.css` — motion must never manage opacity on wall cards, it pins it after dnd-kit drags) while a full inert `DragCardClone` (`dnd-wall.tsx`, scale 1.04 + 1.5° tilt spring, pointer-events-none) rides the pointer. Plain-card reorder is a live preview splice: the grid owns the preview order, `dragOver` swaps it through the wall controller (`dnd-wall.tsx` registration context), and `dragEnd` commits once via `reorderIntentFromIndexes` — cross-collection hovers never open a gap (same-parent guard in the swap) since `planReorder` cannot commit them. The teal insertion ring remains only on collection-kind cards. List-order adjacency semantics unchanged (former `src/lib/dnd.ts` HTML5 module removed).

## Phase 5: Doop redesign — Library shell, SaveCard, favorites (implemented 2026-11-13)

Design source: Doop canvas `EC2CSitLTl` ("Desktop — Library" frame d_xvP0Wcw8). Tokens: surface #FFFFFF / canvas-sunk #E9EBEF / ink #17191D·#565B66·#949BA6 / line #E3E6EB / accent #0A84FF (+soft #E5F0FF) / fresh #30D158; radii 10px (rows) + 16px (cards/panel); fonts Schibsted Grotesk (display) + Instrument Sans (body) — self-hosted via `@fontsource-variable/*` (offline-safe, no Google Fonts link). Dark theme is the repo's own counterpart palette (no Doop dark frame).

- **Schema additions (additive, read-model rebuilt automatically)**: `nodes.favoritedAt` (datetime, nullable), event `v1.nodeFavoriteSet { favorited, happenedAt, nodeId }` (materializer sets/clears favoritedAt; app-local concern — sensor/actuator/protocol untouched), queries `bookmarks.favorites()` (flat, favoritedAt desc), `bookmarks.inTag(tagId)` (flat tag filter), `bookmarks.libraryCounts()` (one row: live/favorited/trashed), `ui_prefs.viewMode` ('grid'|'list', optional in the decoder so pre-existing prefs docs still decode). Collection tones are hashed client-side from collection id over the design's 7-color palette (`features/sidebar/collection-palette.ts`).
- **Shell**: no top header — sidebar rail is the window chrome (drag strip for traffic lights, wordmark, ⌘K search button, LIBRARY All/Favorites/Archived rows, COLLECTIONS tree with tone icons + subtree counts + expand/collapse + inline create/rename, BROWSERS rows fed by `browser_sources` with live/stale dots (live = enabled + no error + lastIngest < 10 min), TAGS chip cloud, sync footer (useSyncStatus pulse + relay/local) + user row (deviceName, gear → settings)). Main content = floating white panel (rounded-2xl, border, card shadow): toolbar (title, count pill, active-tag chip, sort dropdown → ui_prefs.sortMode, grid/list segmented control → ui_prefs.viewMode, accent New button) over the masonry wall (JS greedy shortest-column layout via `wall-layout.ts`, 14px gaps, spring-animated slots; 14px top padding per design review) or list rows.
- **SaveCard** (`cards/save-card.tsx` + `bookmark-card.tsx` + `card-actions.tsx`): photo variant (cover YouTube thumb / Spotify oEmbed / page-metadata og:image, aspect 4/4.8, bottom-gradient overlay body, blur source pill, media badge) vs plain variant (no cover). Meta line = collection name · relative saved time with collection-tone dot; fresh = lastSeenAt < 2 min (green pulse dot, hidden on hover); hover = raise + circular blur actions (favorite/tags/edit/move/trash); trashed = dim + Restore, not draggable. Card wall shows bookmarks only (collections live in the sidebar); "All bookmarks" is the flat live set.
- **LiveStore gotcha (pinned)**: `State.SQLite.datetime` columns store ISO **text** and decode with `Schema.DateFromString` — raw-SQL query result schemas must use `DateFromString`, NOT `DateFromMillis` (the latter is for `datetimeInteger` columns). This bit `bookmarks.favorites`/`inTag` (and latently `inCollectionWithTag`/`tags.*`/`duplicates.candidates` before the swap).
- Views: Library row selection resets collection/tag; collection/tag selection resets to 'all'; Archived is global (restore via card button). Root "All bookmarks" row is the dnd root drop target; tree rows remain `collection:<id>` droppables. Trash checkbox removed (replaced by Archived view); showTrashed pref stays in the schema (unused).
