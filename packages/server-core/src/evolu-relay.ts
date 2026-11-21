// Embedded Evolu relay for the Electron main process: createRelay from
// @evolu/nodejs serves ws://<all-interfaces>:<port>/ (tailnet-reachable) and
// stores only end-to-end-encrypted blobs in <userData>/evolu-relay.db. It
// boots unconditionally with the app and admits exactly the owners the
// renderer registers over IPC; before any registration every WS upgrade is
// rejected, so foreign owners cannot squat the relay.
//
// All Evolu imports stay dynamic: installEvoluNodePolyfills() must run before
// any Evolu module loads, because Electron main's node 24.19 lacks
// Map.prototype.getOrInsertComputed (scripts/evolu-spike REPORT gotcha 1).
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { RELAY_PORT } from "@bookmark/extension-protocol";
import { installEvoluNodePolyfills } from "@bookmark/schema/polyfill";
import type {
  CreateSqliteDriver,
  NativeSqlite,
  SqliteDriver,
} from "@evolu/common";
import { ok } from "@evolu/common";
import { Context, Effect, Fiber, Layer } from "effect";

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

/**
 * What the start fiber leaves behind. Typed structurally so this module never
 * statically imports Evolu.
 */
export interface RelayResources {
  readonly relay: {
    readonly port: number;
    readonly [Symbol.asyncDispose]: () => PromiseLike<void>;
  };
  readonly run: {
    readonly [Symbol.dispose]: () => void;
  };
}

export interface EvoluRelayService {
  readonly isRunning: () => boolean;
  readonly port: number;
  /**
   * Admits `ownerId` on the live set the relay's isOwnerAllowed reads.
   * Returns false (and registers nothing) on a malformed id.
   */
  readonly registerOwner: (ownerId: string) => Effect.Effect<boolean>;
}

export class EvoluRelay extends Context.Service<
  EvoluRelay,
  EvoluRelayService
>()("bookmark/server-core/EvoluRelay") {}

interface StartArgs {
  readonly allowedOwners: Set<string>;
  readonly dbDir: string;
  readonly port: number;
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
    typeof cause === "object" &&
    cause !== null &&
    (cause as { type?: unknown }).type === "SqliteError";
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

/**
 * Creates the relay resources (polyfill -> dynamic Evolu imports -> pinned
 * sqlite driver -> createRun -> createRelay). Throws on failure so the
 * supervised loop can retry.
 */
const createRelayResources = async (
  args: StartArgs
): Promise<RelayResources> => {
  installEvoluNodePolyfills();

  const require = createRequire(import.meta.url);
  const [{ createRelay, createRelayDeps }, evolu, nodejsDistDir] =
    await Promise.all([
      import("@evolu/nodejs"),
      import("@evolu/common"),
      path.dirname(require.resolve("@evolu/nodejs")),
    ]);

  const { createNativeSqliteDriver, createRun, emptyPrototype, Name, Port } =
    evolu;

  // @evolu/nodejs ships loadNativeSqlite without a subpath export; deep-import
  // the dist file next to the resolved entry point (spike pinned-sqlite.ts).
  const { loadNativeSqlite } = await import(
    pathToFileURL(path.join(nodejsDistDir, "NativeSqlite.js")).href
  );

  let nativeSqlite: NativeSqlite | null = null;
  const createSqliteDriver: CreateSqliteDriver = (name, options) => {
    const driver: CreateSqliteDriver = createNativeSqliteDriver({
      databasePath: (databaseName) =>
        path.resolve(args.dbDir, `${databaseName}.db`),
      nativeSqlite: (nativeSqlite ??= loadNativeSqlite({
        rowPrototype: emptyPrototype,
      })),
    });
    return async (run) => {
      const opened = await run.ok<SqliteDriver>(driver(name, options));
      return ok(tolerateDriver(opened));
    };
  };

  const run = createRun({ ...createRelayDeps(), createSqliteDriver });
  try {
    const relay = await run.ok(
      createRelay({
        isOwnerAllowed: (ownerId, { signal }) =>
          !signal.aborted && args.allowedOwners.has(ownerId),
        isOwnerWithinQuota: () => true,
        name: Name.orThrow(RELAY_DB_NAME),
        port: Port.orThrow(args.port),
      })
    );
    return { relay, run };
  } catch (error) {
    run[Symbol.dispose]();
    throw error;
  }
};

export interface EvoluRelayLayerArgs {
  /** Override only for tests; defaults to config.ports.relay (RELAY_PORT). */
  readonly port?: number;
}

export const makeEvoluRelayLive = (
  args: EvoluRelayLayerArgs = {}
): Layer.Layer<EvoluRelay, never, Config | Logger> =>
  Layer.effect(
    EvoluRelay,
    Effect.gen(function* EvoluRelayLive() {
      const config = yield* Config;
      const logger = yield* Logger;
      const port = args.port ?? config.ports.relay ?? RELAY_PORT;
      const dbDir = config.paths.userDataDir;
      mkdirSync(dbDir, { recursive: true });

      const allowedOwners = new Set<string>();
      let resources: RelayResources | null = null;
      let running = false;

      // Parks on Effect.never after a listen so the fiber stays interruptible
      // at a deterministic point when shutdown arrives.
      const startAttempt = Effect.gen(function* startAttempt() {
        const created = yield* Effect.promise(() =>
          createRelayResources({ allowedOwners, dbDir, port })
        ).pipe(Effect.uninterruptible);
        resources = created;
        running = true;
        logger.info(
          `evolu relay listening on port ${created.relay.port} (db: ${path.join(dbDir, `${RELAY_DB_NAME}.db`)})`
        );
        yield* Effect.never;
      });

      const startLoop = Effect.gen(function* startLoop() {
        for (let attempt = 1; attempt <= RELAY_START_ATTEMPTS; attempt += 1) {
          yield* startAttempt.pipe(
            Effect.catchDefect((defect) =>
              Effect.gen(function* onStartDefect() {
                const message =
                  defect instanceof Error ? defect.message : String(defect);
                logger.warn(
                  `evolu relay start attempt ${attempt}/${RELAY_START_ATTEMPTS} failed: ${message}`
                );
                yield* Effect.sleep(`${2 ** (attempt - 1)} seconds`);
              })
            )
          );
        }
        logger.error("evolu relay start failed; staying down");
      });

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
        isRunning: () => running,
        get port(): number {
          return resources?.relay.port ?? port;
        },
        registerOwner: (ownerId) =>
          Effect.sync(() => {
            if (!OWNER_ID_PATTERN.test(ownerId)) {
              logger.warn("evolu relay rejected malformed owner id");
              return false;
            }
            allowedOwners.add(ownerId);
            logger.debug("evolu relay owner registered", { ownerId });
            return true;
          }),
      });
    })
  );

export const EvoluRelayLive: Layer.Layer<EvoluRelay, never, Config | Logger> =
  makeEvoluRelayLive();
