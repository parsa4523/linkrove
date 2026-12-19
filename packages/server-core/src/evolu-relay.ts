/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// Loopback-only embedded Evolu relay for the Electron main process: binds
// strictly to 127.0.0.1 on an ephemeral (or test-specified) port and stores
// only end-to-end-encrypted blobs in <userData>/evolu-relay.db. Remote peers
// never connect directly here; they connect through SyncCoordinator's
// TLS + per-peer-token gateway on :49872 which proxies authorized sockets.
//
// All Evolu imports stay dynamic: installEvoluNodePolyfills() must run before
// any Evolu module loads, because Electron main's node 24.19 lacks
// Map.prototype.getOrInsertComputed (scripts/evolu-spike REPORT gotcha 1).
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import type {
  CreateSqliteDriver,
  NativeSqlite,
  Run,
  SqliteDriver,
} from "@evolu/common";
import type { RelayStorageDep } from "@evolu/common/local-first";
import { installEvoluNodePolyfills } from "@linkrove/schema/polyfill";
import { createNodeWasmSqliteDriver } from "@linkrove/schema/wasm-sqlite-driver";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Predicate,
  Schedule,
  Schema,
} from "effect";
import { WebSocket, WebSocketServer } from "ws";

import { Config } from "./config.ts";
import { Logger } from "./logger.ts";

/** Relay sqlite file: <userData>/evolu-relay.db (reconstructible at will). */
export const RELAY_DB_NAME = "evolu-relay";

/** Retries before the relay gives up and stays down (logged). */
export const RELAY_START_ATTEMPTS = 5;

/**
 * Evolu owner ids are url-safe ids of at most 128 characters (Evolu Id
 * brand); the gate only has to refuse obvious junk before the set lookup.
 */
const OWNER_ID_PATTERN = /^[A-Za-z0-9_-]{10,128}$/u;

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_UNSENT_BROADCAST_BYTES = 16 * 1024 * 1024;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_UPGRADE_REQUIRED = 426;

export type RelaySqliteDriverKind = "auto" | "native" | "wasm";

/**
 * What the start fiber leaves behind. Typed structurally so this module never
 * statically imports Evolu.
 */
export interface RelayResources {
  readonly driverKind: "native" | "wasm";
  readonly relay: {
    readonly port: number;
    readonly [Symbol.asyncDispose]: () => PromiseLike<void>;
  };
  readonly run: {
    readonly [Symbol.dispose]: () => void;
  };
}

export interface EvoluRelayService {
  readonly hasOwner: (ownerId: string) => boolean;
  readonly isRunning: () => boolean;
  readonly port: number;
  /**
   * Admits `ownerId` on the live set the relay's isOwnerAllowed reads.
   * Returns false (and registers nothing) on a malformed id.
   */
  readonly registerOwner: (ownerId: string) => Effect.Effect<boolean>;
  /** Resolves with the bound loopback port once the relay starts listening. */
  readonly waitReady: () => Effect.Effect<number>;
}

export class EvoluRelay extends Context.Service<
  EvoluRelay,
  EvoluRelayService
>()("linkrove/server-core/EvoluRelay") {}

class RelayStartError extends Schema.TaggedError<RelayStartError>()(
  "RelayStartError",
  {
    cause: Schema.Defect(),
    message: Schema.String,
  }
) {}

interface StartArgs {
  readonly allowedOwners: Set<string>;
  readonly dbDir: string;
  readonly driver: RelaySqliteDriverKind;
  readonly port: number;
}

interface NodeNativeSqliteModule {
  readonly isMusl: () => boolean;
  readonly loadNativeSqlite: (opts: {
    readonly rowPrototype: object | null;
  }) => NativeSqlite;
  readonly nativeSqliteTarget: (platform: {
    readonly arch: string;
    readonly isMusl: () => boolean;
    readonly platform: string;
  }) => string | null;
}

/**
 * Evolu's relay init runs bare `create table` DDL on every start (no `if not
 * exists` upstream), so a restart over its own existing db panics with
 * "table … already exists". The relay is reconstructible but its queued mail
 * is not regenerable by clients, so instead of wiping we suppress exactly that
 * failure class: semantically the DDL becomes `if not exists`, first boots are
 * untouched, and any other sqlite error still propagates.
 */
const isAlreadyExistsError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  const cause: unknown = error.cause;
  const causeIsSqlite =
    Predicate.isObject(cause) && cause.type === "SqliteError";
  return causeIsSqlite && error.message.endsWith(" already exists");
};

/**
 * Wraps a SqliteDriver so a bare `create table` that hits an existing table
 * resolves as done. The native addon type-tags its database/statement handles
 * and asserts on `this`, so the tolerance MUST live here (plain JS objects)
 * and never wrap the native handles themselves.
 */
const tolerateDriver = (driver: SqliteDriver): SqliteDriver => ({
  ...driver,
  exec: (query) => {
    try {
      return driver.exec(query);
    } catch (error) {
      if (isAlreadyExistsError(error)) {
        return { changes: 0, rows: [] };
      }
      throw error;
    }
  },
  prepare: (sql) => {
    const statement = driver.prepare(sql);
    return {
      [Symbol.dispose]: statement[Symbol.dispose],
      exec: (parameters) => {
        try {
          return statement.exec(parameters);
        } catch (error) {
          if (isAlreadyExistsError(error)) {
            return { changes: 0, rows: [] };
          }
          throw error;
        }
      },
    };
  },
});

const respondAndDestroy = (
  socket: Duplex,
  statusCode: number,
  reason: string
): void => {
  if (socket.destroyed) {
    return;
  }
  socket.write(`HTTP/1.1 ${String(statusCode)} ${reason}\r\n\r\n`);
  socket.destroy();
};

/**
 * Creates the loopback-only Evolu relay resources (polyfill -> dynamic Evolu
 * imports -> pinned sqlite driver -> createRun -> loopback HTTP/WS server).
 * Throws on failure so the supervised loop can retry.
 */
const createRelayResources = async (
  args: StartArgs
): Promise<RelayResources> => {
  installEvoluNodePolyfills();

  const require = createRequire(import.meta.url);
  const [{ createRelayDeps }, evolu, localFirst, nodejsDistDir] =
    await Promise.all([
      import("@evolu/nodejs"),
      import("@evolu/common"),
      import("@evolu/common/local-first"),
      path.dirname(require.resolve("@evolu/nodejs")),
    ]);

  const {
    Name,
    Uint8Array: EvoluUint8Array,
    createNativeSqliteDriver,
    createRelation,
    createRun,
    createSqlite,
    emptyPrototype,
    ok,
    sql,
    trySync,
    yieldNow,
  } = evolu;

  const {
    applyProtocolMessageAsRelay,
    createBaseSqliteStorageTables,
    createRelaySqliteStorage,
    createRelayStorageTables,
    defaultProtocolMessageMaxSize,
    parseOwnerIdFromOwnerWebSocketTransportUrl,
  } = localFirst;

  // @evolu/nodejs ships loadNativeSqlite without a subpath export; deep-import
  // the dist file next to the resolved entry point (spike pinned-sqlite.ts).
  // On platforms without a native prebuilt (e.g. Windows), fall back to the
  // @evolu/sqlite-wasm Node.js SahPool driver so peer sync works everywhere.
  const nativeModule = (await import(
    pathToFileURL(path.join(nodejsDistDir, "NativeSqlite.js")).href
  )) as NodeNativeSqliteModule;

  const hasNativeTarget =
    nativeModule.nativeSqliteTarget({
      arch: process.arch,
      isMusl: nativeModule.isMusl,
      platform: process.platform,
    }) !== null;

  const driverKind: "native" | "wasm" =
    args.driver === "wasm" || (args.driver === "auto" && !hasNativeTarget)
      ? "wasm"
      : "native";

  let nativeSqlite: NativeSqlite | null = null;
  const wasmDriver =
    driverKind === "wasm" ? createNodeWasmSqliteDriver(args.dbDir) : null;

  const createSqliteDriver: CreateSqliteDriver = (name, options) => {
    const baseDriver: CreateSqliteDriver =
      wasmDriver ??
      createNativeSqliteDriver({
        databasePath: (databaseName) =>
          path.resolve(args.dbDir, `${databaseName}.db`),
        nativeSqlite: (nativeSqlite ??= nativeModule.loadNativeSqlite({
          rowPrototype: emptyPrototype,
        })),
      });
    return async (run) => {
      const opened = await run.ok<SqliteDriver>(baseDriver(name, options));
      return ok(tolerateDriver(opened));
    };
  };

  const run = createRun({ ...createRelayDeps(), createSqliteDriver });
  let sqlite: {
    readonly [Symbol.asyncDispose]: () => PromiseLike<void>;
  } | null = null;
  let relayRun: {
    readonly [Symbol.asyncDispose]: () => PromiseLike<void>;
  } | null = null;
  let server: http.Server | null = null;
  let wss: WebSocketServer | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  try {
    const openedSqlite = await run.ok(
      createSqlite(Name.orThrow(RELAY_DB_NAME))
    );
    sqlite = openedSqlite;
    const storageDeps = { ...run.deps, sqlite: openedSqlite };
    // Always run table creation — tolerateDriver turns bare CREATE TABLE into
    // IF NOT EXISTS, so both fresh, 0-byte, and populated DBs initialize cleanly.
    createBaseSqliteStorageTables(storageDeps);
    createRelayStorageTables(storageDeps);

    const storage = createRelaySqliteStorage(storageDeps)({
      isOwnerWithinQuota: () => true,
    });
    const createdRelayRun = run.create({ storage });
    relayRun = createdRelayRun;
    const ownerSocketRelation = createRelation<string, WebSocket>();
    const activeSockets = new WeakSet<WebSocket>();
    const unsentBroadcastBytes = new WeakMap<WebSocket, number>();
    let isDisposing = false;

    const httpServer = http.createServer((request, response) => {
      const reqPath = request.url?.split("?")[0];
      if (
        reqPath === "/health" &&
        (request.method === "GET" || request.method === "HEAD")
      ) {
        const check = trySync(() =>
          openedSqlite.exec(sql`select count(*) from sqlite_schema;`)
        );
        response.writeHead(check.ok ? 200 : 503, {
          "content-type": "application/json",
        });
        response.end(JSON.stringify({ status: check.ok ? "ok" : "error" }));
        return;
      }
      response.writeHead(HTTP_UPGRADE_REQUIRED, {
        connection: "Upgrade",
        upgrade: "websocket",
      });
      response.end();
    });
    server = httpServer;

    const wsServer = new WebSocketServer({
      maxPayload: defaultProtocolMessageMaxSize,
      noServer: true,
    });
    wss = wsServer;

    const heartbeat = setInterval(() => {
      for (const client of wsServer.clients) {
        if (client.readyState !== WebSocket.OPEN) {
          continue;
        }
        if (client.bufferedAmount > 0 || client.isPaused) {
          continue;
        }
        if (!activeSockets.has(client)) {
          client.terminate();
          continue;
        }
        activeSockets.delete(client);
        client.ping();
        client.send("");
      }
    }, HEARTBEAT_INTERVAL_MS);
    pingTimer = heartbeat;

    httpServer.on("upgrade", (request, socket, head) => {
      // oxlint-disable-next-line no-empty-function -- swallow raw upgrade socket errors
      socket.on("error", () => {});
      if (isDisposing) {
        socket.destroy();
        return;
      }
      const ownerId =
        request.url === undefined
          ? null
          : parseOwnerIdFromOwnerWebSocketTransportUrl(request.url);
      if (ownerId === null) {
        respondAndDestroy(socket, HTTP_BAD_REQUEST, "Bad Request");
        return;
      }
      if (!args.allowedOwners.has(ownerId)) {
        respondAndDestroy(socket, HTTP_UNAUTHORIZED, "Unauthorized");
        return;
      }
      wsServer.handleUpgrade(request, socket, head, (ws) => {
        wsServer.emit("connection", ws, request);
      });
    });

    wsServer.on("connection", (ws, request) => {
      ws.send("");
      activeSockets.add(ws);
      request.socket.on("data", () => {
        activeSockets.add(ws);
      });

      const options = {
        broadcast: (ownerId: string, message: Uint8Array) => {
          for (const socket of ownerSocketRelation.iterateB(ownerId)) {
            if (socket === ws || socket.readyState !== WebSocket.OPEN) {
              continue;
            }
            const unsent =
              (unsentBroadcastBytes.get(socket) ?? 0) + message.byteLength;
            if (unsent > MAX_UNSENT_BROADCAST_BYTES) {
              socket.terminate();
              continue;
            }
            unsentBroadcastBytes.set(socket, unsent);
            socket.send(message, { binary: true }, () => {
              unsentBroadcastBytes.set(
                socket,
                Math.max(
                  0,
                  (unsentBroadcastBytes.get(socket) ?? 0) - message.byteLength
                )
              );
            });
          }
        },
        subscribe: (ownerId: string) => {
          ownerSocketRelation.add(ownerId, ws);
        },
        unsubscribe: (ownerId: string) => {
          ownerSocketRelation.remove(ownerId, ws);
        },
      };

      const requests: Uint8Array[] = [];
      const serveRequests = async (taskRun: Run<RelayStorageDep>) => {
        try {
          while (requests.length > 0) {
            if (isDisposing || ws.readyState !== WebSocket.OPEN) {
              break;
            }
            // oxlint-disable-next-line no-await-in-loop -- sequential per-socket queue
            await taskRun.ok(yieldNow);
            const nextRequest = requests.shift();
            if (nextRequest === undefined) {
              break;
            }
            // oxlint-disable-next-line no-await-in-loop -- sequential per-socket queue
            const response = await taskRun.abortable(
              applyProtocolMessageAsRelay(nextRequest, options)
            );
            if (!response.ok) {
              if (response.error.type === "AbortError") {
                break;
              }
              continue;
            }
            if (isDisposing || ws.readyState !== WebSocket.OPEN) {
              break;
            }
            // oxlint-disable-next-line no-await-in-loop -- backpressure per Evolu relay contract
            await taskRun.ok(async () => {
              if (ws.readyState !== WebSocket.OPEN) {
                return ok();
              }
              const { promise, resolve } = Promise.withResolvers<boolean>();
              ws.send(response.value.message, { binary: true }, () => {
                // Ignore expected send errors on closing/broken sockets.
                resolve(true);
              });
              await promise;
              return ok();
            });
          }
        } finally {
          if (ws.readyState === WebSocket.OPEN) {
            ws.resume();
          }
        }
        return ok();
      };

      ws.on("message", (message) => {
        if (isDisposing || !EvoluUint8Array.is(message)) {
          return;
        }
        requests.push(message);
        if (ws.isPaused) {
          return;
        }
        ws.pause();
        void createdRelayRun.abortable(serveRequests);
      });

      ws.on("close", () => {
        ownerSocketRelation.removeByB(ws);
        requests.length = 0;
      });

      // oxlint-disable-next-line no-empty-function -- swallow malformed ws frame errors
      ws.on("error", () => {});
    });

    httpServer.listen(args.port, "127.0.0.1");
    await once(httpServer, "listening");
    const address = httpServer.address() as AddressInfo | null;
    if (address === null) {
      throw new Error("Expected TCP address for loopback Evolu relay");
    }

    const relay = {
      port: address.port,
      [Symbol.asyncDispose]: async () => {
        isDisposing = true;
        clearInterval(heartbeat);
        for (const client of wsServer.clients) {
          client.terminate();
        }
        httpServer.closeAllConnections();
        await promisify((done: () => void) => {
          wsServer.close(done);
        })();
        await promisify((done: () => void) => {
          httpServer.close(done);
        })();
        await createdRelayRun[Symbol.asyncDispose]();
        await openedSqlite[Symbol.asyncDispose]();
      },
    };

    return { driverKind, relay, run };
  } catch (error) {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
    }
    if (wss !== null) {
      for (const client of wss.clients) {
        client.terminate();
      }
      try {
        wss.close();
      } catch {
        // Ignore cleanup failure.
      }
    }
    if (server !== null) {
      try {
        server.closeAllConnections();
        server.close();
      } catch {
        // Ignore cleanup failure.
      }
    }
    if (relayRun !== null) {
      try {
        await relayRun[Symbol.asyncDispose]();
      } catch {
        // Ignore cleanup failure.
      }
    }
    if (sqlite !== null) {
      try {
        await sqlite[Symbol.asyncDispose]();
      } catch {
        // Ignore cleanup failure.
      }
    }
    run[Symbol.dispose]();
    throw error;
  }
};

export interface EvoluRelayLayerArgs {
  /**
   * SQLite backend selection: "auto" uses @evolu/nodejs native SQLite where
   * available and falls back to @evolu/sqlite-wasm on unsupported platforms
   * (e.g. Windows). Override in tests to exercise the WASM path directly.
   */
  readonly driver?: RelaySqliteDriverKind;
  /** Override only for tests; defaults to 0 (ephemeral loopback port). */
  readonly port?: number;
}

const RELAY_RETRY_SCHEDULE = Schedule.max([
  Schedule.exponential(Duration.seconds(1)),
  Schedule.recurs(RELAY_START_ATTEMPTS - 1),
]);

export const makeEvoluRelayLive = (
  args: EvoluRelayLayerArgs = {}
): Layer.Layer<EvoluRelay, never, Config | Logger> =>
  Layer.effect(
    EvoluRelay,
    Effect.gen(function* EvoluRelayLive() {
      const config = yield* Config;
      const logger = yield* Logger;
      const driver = args.driver ?? "auto";
      const port = args.port ?? 0;
      const dbDir = config.paths.userDataDir;
      mkdirSync(dbDir, { recursive: true });

      const allowedOwners = new Set<string>();
      const readyDeferred = yield* Deferred.make<number>();
      let resources: RelayResources | null = null;
      let running = false;
      let attemptNumber = 0;

      const startOnce = Effect.uninterruptible(
        Effect.gen(function* acquireRelay() {
          attemptNumber += 1;
          const created = yield* Effect.tryPromise({
            catch: (cause) =>
              new RelayStartError({
                cause,
                message: cause instanceof Error ? cause.message : String(cause),
              }),
            try: () =>
              createRelayResources({ allowedOwners, dbDir, driver, port }),
          });
          resources = created;
          running = true;
          yield* Deferred.succeed(readyDeferred, created.relay.port);
          logger.info(
            `evolu loopback relay listening on 127.0.0.1:${String(created.relay.port)} (driver: ${created.driverKind}, dir: ${dbDir})`
          );
        })
      ).pipe(
        Effect.tapError((failure) =>
          Effect.sync(() => {
            logger.warn(
              `evolu relay start attempt ${String(attemptNumber)}/${String(RELAY_START_ATTEMPTS)} failed: ${failure.message}`
            );
          })
        )
      );

      const startLoop = startOnce.pipe(
        Effect.retry(RELAY_RETRY_SCHEDULE),
        Effect.andThen(Effect.never),
        Effect.catchTag("RelayStartError", () =>
          Effect.sync(() => {
            logger.error("evolu relay start failed; staying down");
          })
        )
      );

      const fiber = yield* Effect.forkScoped(startLoop);
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* shutdownRelay() {
          yield* Fiber.interrupt(fiber);
          const current = resources;
          resources = null;
          running = false;
          if (current !== null) {
            yield* Effect.promise(async () => {
              await current.relay[Symbol.asyncDispose]();
            });
            current.run[Symbol.dispose]();
            logger.info("evolu relay stopped");
          }
        })
      );

      return EvoluRelay.of({
        hasOwner: (ownerId) => allowedOwners.has(ownerId),
        isRunning: () => running,
        get port(): number {
          return resources?.relay.port ?? port;
        },
        registerOwner: Effect.fn("EvoluRelay.registerOwner")(
          function* registerOwner(ownerId: string) {
            return yield* Effect.sync(() => {
              if (!OWNER_ID_PATTERN.test(ownerId)) {
                logger.warn("evolu relay rejected malformed owner id");
                return false;
              }
              allowedOwners.add(ownerId);
              logger.debug("evolu relay owner registered", { ownerId });
              return true;
            });
          }
        ),
        waitReady: () => Deferred.await(readyDeferred),
      });
    })
  );

export const EvoluRelayLive: Layer.Layer<EvoluRelay, never, Config | Logger> =
  makeEvoluRelayLive();
