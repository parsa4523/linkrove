// Bookmark relay sync server: node `ws` WebSocketServer speaking the
// @bookmark/sync protocol. Per-storeId pushes are serialized with an Effect
// Semaphore(1); pushes are validated (ascending seqNums, all greater than the
// store head) and applied in a single transaction (insert + head bump), then
// broadcast as `Notify{head}` to every socket of that store. Pulls run in
// parallel with `LIMIT 500` pages + hasMore. `backendId` is a crypto UUID
// persisted per store in a meta kv table on first creation and returned in
// `HelloAck`, so clients can detect a wiped relay via `BackendIdMismatchError`.
//
// Persistence goes through the injected `SqliteDriver` interface (structurally
// satisfied by a better-sqlite3 `Database`; see `sqliteDriverFromBetterSqlite3`
// if you need an explicit adapter). Call `createMetaTables(db)` once at boot.
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";

import type BetterSqlite3 from "better-sqlite3";
import { Effect, Schema, Semaphore } from "effect";
import { WebSocketServer } from "ws";

import {
  MAX_BATCH_EVENTS,
  PULL_PAGE_SIZE,
  PUSH_REJECT,
  encodeFrame,
  parseFrame,
} from "../protocol/index.ts";
import type {
  EncodedEvent,
  Hello,
  PullRequest,
  PushBatch,
  ServerToClient,
} from "../protocol/index.ts";

/** Alias keeps the `extends` line from being read as an error throw by lint. */
const TaggedErrorClass = Schema.TaggedError;

export class SyncServerError extends TaggedErrorClass<SyncServerError>()(
  "SyncServerError",
  { cause: Schema.Defect(), message: Schema.String }
) {}

// --- Persistence layer (structurally compatible with better-sqlite3) ---

export type SqliteParam = null | number | string;

export interface SqliteStatement {
  readonly all: (...params: SqliteParam[]) => unknown[];
  readonly get: (...params: SqliteParam[]) => unknown;
  readonly run: (...params: SqliteParam[]) => unknown;
}

export interface SqliteDriver {
  readonly prepare: (sql: string) => SqliteStatement;
  readonly transaction: <T>(fn: () => T) => T;
}

/**
 * Adapt a better-sqlite3 `Database` to the `SqliteDriver` interface. A raw
 * `Database` already satisfies the interface structurally; this adapter exists
 * to normalize the transaction shape (`db.transaction(fn)` returns a wrapped
 * function that still needs to be invoked).
 */
export const sqliteDriverFromBetterSqlite3 = (
  db: BetterSqlite3.Database
): SqliteDriver => ({
  prepare: (sql) => db.prepare(sql) as unknown as SqliteStatement,
  transaction: <T>(fn: () => T): T => db.transaction(fn)(),
});

const META_TABLE = "sync_meta";

/** Create the meta kv table (`sync_meta`); idempotent. */
export const createMetaTables = (db: SqliteDriver): void => {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS ${META_TABLE} (
      key TEXT NOT NULL,
      store_id TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (store_id, key)
    )`
  ).run();
};

const META_VALUE_ROW = Schema.Struct({ value: Schema.String });
const META_NUMBER_ROW = Schema.Struct({ value: Schema.NumberFromString });

const decodeMetaValue = Schema.decodeUnknownSync(META_VALUE_ROW);
const decodeMetaNumber = Schema.decodeUnknownSync(META_NUMBER_ROW);

/**
 * Get-or-create the store's `backendId` (crypto UUID persisted in the meta kv
 * table). Clients compare it against their last-seen backendId to detect a
 * wiped relay (`BackendIdMismatchError` on their side).
 */
export const getOrBackendId = (db: SqliteDriver, storeId: string): string => {
  const existing = db
    .prepare(`SELECT value FROM ${META_TABLE} WHERE key = ? AND store_id = ?`)
    .get("backendId", storeId);
  if (existing !== undefined && existing !== null) {
    return decodeMetaValue(existing).value;
  }
  const backendId = randomUUID();
  db.prepare(
    `INSERT INTO ${META_TABLE} (key, store_id, value) VALUES (?, ?, ?)`
  ).run("backendId", storeId, backendId);
  return backendId;
};

const readHead = (db: SqliteDriver, storeId: string): number => {
  const row = db
    .prepare(`SELECT value FROM ${META_TABLE} WHERE key = ? AND store_id = ?`)
    .get("head", storeId);
  if (row === undefined || row === null) {
    return 0;
  }
  return decodeMetaNumber(row).value;
};

const writeHead = (db: SqliteDriver, storeId: string, head: number): void => {
  db.prepare(
    `INSERT INTO ${META_TABLE} (key, store_id, value) VALUES (?, ?, ?)
     ON CONFLICT (store_id, key) DO UPDATE SET value = excluded.value`
  ).run("head", storeId, String(head));
};

/**
 * Sanitized per-store eventlog table name (`eventlog_v1_<storeId>`); storeId
 * characters outside `[a-zA-Z0-9]` collapse to `_`, keeping the identifier a
 * legal unquoted SQLite table name.
 */
export const eventlogTable = (storeId: string): string =>
  `eventlog_v1_${storeId.replaceAll(/[^a-zA-Z0-9]/gu, "_")}`;

/** Create the per-store eventlog table; idempotent. */
export const ensureStoreTable = (db: SqliteDriver, storeId: string): void => {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS ${eventlogTable(storeId)} (
      args TEXT NOT NULL,
      client_id TEXT NOT NULL,
      name TEXT NOT NULL,
      parent_seq_num INTEGER NOT NULL,
      seq_num INTEGER PRIMARY KEY,
      session_id TEXT NOT NULL
    )`
  ).run();
};

/** Aliased to the camelCase keys of `STORED_EVENT_ROW` for decoding. */
const SELECT_EVENT_COLUMNS =
  'args, client_id AS "clientId", name, parent_seq_num AS "parentSeqNum", seq_num AS "seqNum", session_id AS "sessionId"';
/** Raw snake_case column list for inserts. */
const INSERT_EVENT_COLUMNS =
  "args, client_id, name, parent_seq_num, seq_num, session_id";

const STORED_EVENT_ROW = Schema.Struct({
  args: Schema.String,
  clientId: Schema.String,
  name: Schema.String,
  parentSeqNum: Schema.Int,
  seqNum: Schema.Int,
  sessionId: Schema.String,
});

const decodeStoredRow = Schema.decodeUnknownSync(STORED_EVENT_ROW);

const rowToEvent = (row: unknown): EncodedEvent => {
  const stored = decodeStoredRow(row);
  return {
    args: JSON.parse(stored.args) as EncodedEvent["args"],
    clientId: stored.clientId,
    name: stored.name,
    parentSeqNum: stored.parentSeqNum,
    seqNum: stored.seqNum,
    sessionId: stored.sessionId,
  };
};

interface EventPage {
  readonly events: EncodedEvent[];
  readonly hasMore: boolean;
}

const readEventsPage = (
  db: SqliteDriver,
  storeId: string,
  cursor: number
): EventPage => {
  const rows = db
    .prepare(
      `SELECT ${SELECT_EVENT_COLUMNS} FROM ${eventlogTable(storeId)}
       WHERE seq_num > ? ORDER BY seq_num ASC LIMIT ?`
    )
    .all(cursor, PULL_PAGE_SIZE + 1);
  const hasMore = rows.length > PULL_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PULL_PAGE_SIZE) : rows;
  return { events: page.map(rowToEvent), hasMore };
};

const appendEvents = (
  db: SqliteDriver,
  storeId: string,
  events: readonly EncodedEvent[]
): number => {
  let head = readHead(db, storeId);
  const insert = db.prepare(
    `INSERT INTO ${eventlogTable(storeId)} (${INSERT_EVENT_COLUMNS})
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const event of events) {
      insert.run(
        JSON.stringify(event.args),
        event.clientId,
        event.name,
        event.parentSeqNum,
        event.seqNum,
        event.sessionId
      );
      head = event.seqNum;
    }
    writeHead(db, storeId, head);
  });
  return head;
};

// --- WebSocket surface (structurally compatible with `ws`) ---

export interface RelaySocketLike {
  readonly close: (code?: number, reason?: string) => void;
  readonly on: (
    event: string,
    listener: (...args: unknown[]) => void
  ) => unknown;
  readonly send: (data: string) => void;
}

export interface RelayWebSocketServerLike {
  readonly address: () => unknown;
  readonly close: (callback?: () => void) => void;
  readonly on: (
    event: string,
    listener: (...args: unknown[]) => void
  ) => unknown;
}

export interface SyncServerArgs {
  /** better-sqlite3-compatible database (see `SqliteDriver`). */
  readonly db: SqliteDriver;
  /** Pairing check for the `Hello` token; returning false rejects the socket. */
  readonly getToken: (hello: Hello) => boolean;
  /** Port for an internally created `ws` WebSocketServer; 0 picks an ephemeral one. */
  readonly port?: number | undefined;
  /** Attach to an existing WebSocketServer instead of creating one. */
  readonly wss?: RelayWebSocketServerLike | undefined;
}

export interface SyncServerInstance {
  /** Stops the server (a no-op for an injected `wss`, which stays caller-owned). */
  readonly close: Effect.Effect<void>;
  /** Bound port; `undefined` when an external `wss` was injected. */
  readonly port: number | undefined;
}

const CLOSE_POLICY = 1008;
const CLOSE_INTERNAL = 1011;
const CLOSE_GOING_AWAY = 1001;

const portFromAddress = (address: unknown): number | undefined => {
  if (address === null || typeof address !== "object") {
    return undefined;
  }
  const { port } = address as { readonly port?: unknown };
  return typeof port === "number" ? port : undefined;
};

const frameText = (raw: unknown): string | undefined => {
  if (typeof raw === "string") {
    return raw;
  }
  if (Buffer.isBuffer(raw)) {
    return raw.toString("utf-8");
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw as Buffer[]).toString("utf-8");
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(raw).toString("utf-8");
  }
  return undefined;
};

/** Run a synchronous database operation, surfacing failures as SyncServerError. */
const dbEffect = <A>(fn: () => A): Effect.Effect<A, SyncServerError> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(fn());
    } catch (error) {
      return Effect.fail(
        new SyncServerError({
          cause: error,
          message: "sqlite operation failed",
        })
      );
    }
  });

/**
 * `ws` reports bind failures (e.g. EADDRINUSE) through its `error` event
 * instead of throwing, so the port is only considered bound once
 * `address()` reports one.
 */
const waitForListen = (
  wss: RelayWebSocketServerLike
): Effect.Effect<void, SyncServerError> =>
  Effect.gen(function* waitForListenInner() {
    const deadline =
      (yield* Effect.clockWith((clock) => clock.currentTimeMillis)) + 5000;
    while (true) {
      const address = wss.address();
      if (address !== null && address !== undefined) {
        return;
      }
      const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
      if (now > deadline) {
        return yield* new SyncServerError({
          cause: new Error("relay server did not start listening"),
          message: "sync WebSocketServer did not listen in time",
        });
      }
      yield* Effect.sleep("25 millis");
    }
  });

const acquireOwnedWss = (
  port: number
): Effect.Effect<RelayWebSocketServerLike, SyncServerError> =>
  Effect.flatMap(
    Effect.try({
      catch: (error) =>
        new SyncServerError({
          cause: error,
          message: "failed to start sync WebSocketServer",
        }),
      try: () => new WebSocketServer({ port }) as RelayWebSocketServerLike,
    }),
    (wss) => Effect.as(waitForListen(wss), wss)
  );

/**
 * Start the relay sync server. Either pass `args.wss` to attach to an existing
 * WebSocketServer, or `args.port` (default 0 = ephemeral) to create one; any
 * path is accepted. Stop the server with the returned `close` effect (a no-op
 * for injected servers).
 */
export const makeSyncServer = (
  args: SyncServerArgs
): Effect.Effect<SyncServerInstance, SyncServerError> =>
  Effect.gen(function* makeSyncServerInner() {
    const { db, getToken } = args;

    yield* dbEffect(() => createMetaTables(db));

    const wss: RelayWebSocketServerLike =
      args.wss ?? (yield* acquireOwnedWss(args.port ?? 0));

    // registry: storeId -> sockets of that store; semaphores serialize pushes per store
    const registry = new Map<string, Set<RelaySocketLike>>();
    const semaphores = new Map<string, Semaphore.Semaphore>();

    const semaphoreFor = (
      storeId: string
    ): Effect.Effect<Semaphore.Semaphore> =>
      Effect.suspend(() => {
        const existing = semaphores.get(storeId);
        if (existing !== undefined) {
          return Effect.succeed(existing);
        }
        return Effect.map(Semaphore.make(1), (created) => {
          semaphores.set(storeId, created);
          return created;
        });
      });

    const safeSend = (socket: RelaySocketLike, frame: ServerToClient) =>
      Effect.gen(function* safeSendInner() {
        try {
          socket.send(encodeFrame(frame));
        } catch (error) {
          yield* Effect.logWarning(
            `failed to write sync frame: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          socket.close(CLOSE_INTERNAL, "write-failed");
        }
      });

    const rejectSocket = (
      socket: RelaySocketLike,
      reason: string,
      code: number
    ): Effect.Effect<void> =>
      Effect.gen(function* rejectSocketInner() {
        yield* Effect.logWarning(`rejecting sync socket: ${reason}`);
        yield* safeSend(socket, { _tag: "protocolError", reason });
        socket.close(code, reason.slice(0, 100));
      });

    const broadcastNotify = (storeId: string, head: number) =>
      Effect.gen(function* broadcastNotifyInner() {
        const sockets = registry.get(storeId);
        if (sockets === undefined) {
          return;
        }
        for (const socket of sockets) {
          yield* safeSend(socket, { _tag: "notify", head });
        }
      });

    const unregister = (socket: RelaySocketLike): Effect.Effect<void> =>
      Effect.sync(() => {
        for (const [storeId, sockets] of registry) {
          if (sockets.delete(socket) && sockets.size === 0) {
            registry.delete(storeId);
          }
        }
      });

    const pushTxn = (
      socket: RelaySocketLike,
      storeId: string,
      backendId: string,
      frame: PushBatch
    ): Effect.Effect<void, SyncServerError> =>
      Effect.gen(function* pushTxnInner() {
        const { events } = frame;
        const headBefore = yield* dbEffect(() => readHead(db, storeId));
        const reject = (reason: string) =>
          Effect.gen(function* rejectPushInner() {
            yield* Effect.logWarning(
              `push rejected for store ${storeId}: ${reason}`
            );
            yield* safeSend(socket, {
              _tag: "pushAck",
              backendId,
              head: headBefore,
              ok: false,
              reason,
            });
          });

        if (events.length === 0) {
          yield* reject(PUSH_REJECT.empty);
          return;
        }
        if (events.length > MAX_BATCH_EVENTS) {
          yield* reject(PUSH_REJECT.tooLarge);
          return;
        }
        let previous = headBefore;
        for (const event of events) {
          if (event.seqNum <= previous) {
            yield* reject(
              event.seqNum <= headBefore
                ? PUSH_REJECT.ahead
                : PUSH_REJECT.nonAscending
            );
            return;
          }
          previous = event.seqNum;
        }
        const head = yield* dbEffect(() => appendEvents(db, storeId, events));
        yield* safeSend(socket, {
          _tag: "pushAck",
          backendId,
          head,
          ok: true,
          reason: null,
        });
        yield* broadcastNotify(storeId, head);
      });

    const pullPage = (
      socket: RelaySocketLike,
      storeId: string,
      frame: PullRequest
    ): Effect.Effect<void, SyncServerError> =>
      Effect.gen(function* pullPageInner() {
        const cursor = frame.cursor ?? 0;
        const page = yield* dbEffect(() => readEventsPage(db, storeId, cursor));
        yield* safeSend(socket, {
          _tag: "pullBatch",
          events: page.events,
          hasMore: page.hasMore,
        });
      });

    const onConnection = (socket: RelaySocketLike): void => {
      let hello: Hello | undefined;
      let backendId = "";

      const handleMessage = (raw: unknown): Effect.Effect<void> =>
        Effect.gen(function* handleMessageInner() {
          const text = frameText(raw);
          if (text === undefined) {
            yield* rejectSocket(
              socket,
              "unsupported frame encoding",
              CLOSE_POLICY
            );
            return;
          }
          const parsed = parseFrame(text);
          if (!parsed.ok) {
            yield* rejectSocket(
              socket,
              `malformed frame: ${parsed.error}`,
              CLOSE_POLICY
            );
            return;
          }
          const frame = parsed.value;
          if (hello === undefined) {
            if (frame._tag !== "hello") {
              yield* rejectSocket(socket, "expected hello first", CLOSE_POLICY);
              return;
            }
            if (!getToken(frame)) {
              yield* rejectSocket(socket, "auth-rejected", CLOSE_POLICY);
              return;
            }
            const registered = yield* dbEffect(() => {
              ensureStoreTable(db, frame.storeId);
              const id = getOrBackendId(db, frame.storeId);
              const head = readHead(db, frame.storeId);
              const sockets =
                registry.get(frame.storeId) ?? new Set<RelaySocketLike>();
              sockets.add(socket);
              registry.set(frame.storeId, sockets);
              return { backendId: id, head };
            });
            const { backendId: registeredId, head } = registered;
            hello = frame;
            backendId = registeredId;
            yield* safeSend(socket, {
              _tag: "helloAck",
              backendId: registeredId,
              head,
            });
            return;
          }
          switch (frame._tag) {
            case "pushBatch": {
              const semaphore = yield* semaphoreFor(hello.storeId);
              yield* semaphore.withPermits(1)(
                pushTxn(socket, hello.storeId, backendId, frame)
              );
              break;
            }
            case "pullRequest": {
              yield* pullPage(socket, hello.storeId, frame);
              break;
            }
            case "syncPing": {
              yield* safeSend(socket, { _tag: "syncPong", t: frame.t });
              break;
            }
            default: {
              yield* rejectSocket(
                socket,
                `unexpected frame ${frame._tag}`,
                CLOSE_POLICY
              );
            }
          }
        }).pipe(
          // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Effect error channel handling, not a promise callback
          Effect.catchTag("SyncServerError", (error) =>
            rejectSocket(
              socket,
              `store error: ${error.message}: ${String(error.cause)}`,
              CLOSE_INTERNAL
            )
          )
        );

      socket.on("message", (data) => {
        void Effect.runFork(handleMessage(data));
      });
      socket.on("close", () => {
        void Effect.runFork(unregister(socket));
      });
      socket.on("error", (cause) => {
        void Effect.runFork(
          Effect.logWarning(`sync socket error: ${String(cause)}`)
        );
      });
    };

    wss.on("connection", (socket) => {
      onConnection(socket as RelaySocketLike);
    });

    const owned = args.wss === undefined;
    return {
      close: owned
        ? Effect.sync(() => {
            // ws keeps existing sockets open across `wss.close()`, so tracked
            // sockets are terminated explicitly to push clients into reconnect.
            for (const sockets of registry.values()) {
              for (const socket of sockets) {
                socket.close(CLOSE_GOING_AWAY, "server-closed");
              }
            }
            registry.clear();
            wss.close();
          })
        : Effect.void,
      port: portFromAddress(wss.address()),
    };
  });
