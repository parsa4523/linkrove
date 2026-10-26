/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// HostSyncServer service: hosts @bookmark/sync/server on the relay port,
// backed by the SqlClient driver and validating sync hellos against the
// pairing token file (same file the extension gateway uses).
import { Context, Effect, Layer, Schema } from "effect";

import { Config, tokenMatches } from "./config.ts";
import type { ConfigError } from "./config.ts";
import { Logger } from "./logger.ts";
import { SqlClient } from "./sql.ts";
import type { SqlError, SqliteDriver } from "./sql.ts";

export const DEFAULT_STORE_ID = "bookmarks";

export interface SyncHelloLike {
  readonly token: string | null;
}

export interface SyncServerStartArgs {
  readonly db: SqliteDriver;
  readonly getToken: (hello: SyncHelloLike) => boolean;
  readonly port?: number | undefined;
}

export interface SyncServerInstanceLike {
  readonly close: Effect.Effect<void>;
  readonly port: number | undefined;
}

/** Contract shape of `@bookmark/sync/server` (matches the shipped module). */
export interface SyncServerModule {
  readonly makeSyncServer?: (
    args: SyncServerStartArgs
  ) => Effect.Effect<SyncServerInstanceLike, SyncServerError>;
}

const SYNC_SERVER_SPECIFIER = ["@bookmark", "sync/server"].join("/");

/**
 * Resolve the sync server factory at runtime; `null` while @bookmark/sync is
 * still a stub (callers surface SyncServerUnavailable).
 */
export const loadSyncServerFactory = async (): Promise<
  | ((
      args: SyncServerStartArgs
    ) => Effect.Effect<SyncServerInstanceLike, SyncServerError>)
  | null
> => {
  try {
    const mod = (await import(
      SYNC_SERVER_SPECIFIER
    )) as Partial<SyncServerModule>;
    const { makeSyncServer } = mod;
    if (makeSyncServer === undefined) {
      return null;
    }
    return (args) => makeSyncServer(args);
  } catch {
    return null;
  }
};

export class SyncServerError extends Schema.TaggedError<SyncServerError>()(
  "SyncServerError",
  { cause: Schema.Defect(), message: Schema.String }
) {}

export class SyncServerUnavailable extends Schema.TaggedError<SyncServerUnavailable>()(
  "SyncServerUnavailable",
  { message: Schema.String }
) {}

export type HostSyncServerError =
  | ConfigError
  | SqlError
  | SyncServerError
  | SyncServerUnavailable;

export interface HostSyncServerService {
  readonly getToken: () => Effect.Effect<string, ConfigError>;
  readonly isRunning: () => boolean;
  readonly start: () => Effect.Effect<void, HostSyncServerError>;
  readonly stop: () => Effect.Effect<void, SyncServerError>;
}

export class HostSyncServer extends Context.Service<
  HostSyncServer,
  HostSyncServerService
>()("bookmark/server-core/HostSyncServer") {}

interface OwnedSyncServer {
  readonly close: Effect.Effect<void>;
}

export const HostSyncServerLive: Layer.Layer<
  HostSyncServer,
  never,
  Config | Logger | SqlClient
> = Layer.effect(
  HostSyncServer,
  Effect.gen(function* HostSyncServerLive() {
    const config = yield* Config;
    const logger = yield* Logger;
    const sql = yield* SqlClient;

    let running = false;
    let handle: OwnedSyncServer | null = null;

    const closeHandle = Effect.gen(function* closeHandle() {
      const current = handle;
      handle = null;
      running = false;
      if (current === null) {
        return;
      }
      yield* current.close;
    });

    yield* Effect.addFinalizer(() => closeHandle);

    const start = Effect.gen(function* startRelayServer() {
      if (running) {
        return;
      }
      yield* sql.init();
      yield* sql.ensureEventlogTable(DEFAULT_STORE_ID);
      const makeServer = yield* Effect.gen(function* loadSyncServer() {
        const loaded = yield* Effect.promise(() => loadSyncServerFactory());
        if (loaded !== null) {
          return loaded;
        }
        return yield* new SyncServerUnavailable({
          message:
            "@bookmark/sync/server is not implemented yet; relay hosting unavailable",
        });
      });
      const token = yield* config.getToken();
      const driver = sql.driver();
      const port = config.ports.relay;
      const instance = yield* makeServer({
        db: driver,
        getToken: (hello) => tokenMatches(hello.token ?? "", token),
        port,
      }).pipe(
        Effect.mapError(
          (cause) =>
            new SyncServerError({
              cause,
              message: "sync server failed to start",
            })
        )
      );
      handle = { close: instance.close };
      running = true;
      logger.info(
        `relay sync server listening on port ${String(instance.port ?? port)}`
      );
    });

    const stop = Effect.gen(function* stopRelayServer() {
      yield* closeHandle;
    });

    return HostSyncServer.of({
      getToken: () => config.getToken(),
      isRunning: () => running,
      start: () => start,
      stop: () => stop,
    });
  })
);
