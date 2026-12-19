// Node-side Evolu test harness: in-process worker pairs, native SQLite pinned
// under a per-test-file temp dir, sync disabled. Adapted from the proven
// scripts/evolu-spike wiring.

import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  AppName,
  createBroadcastChannel,
  createConsole,
  createConsoleStoreOutput,
  createMessageChannel,
  createMessagePort,
  createWebSocket,
  createEvolu,
  createRun,
  createRunDefaultDeps,
  createSharedWorker,
  createWorker,
  createXChaCha20Poly1305,
  testCreateLockManager,
  createNativeSqliteDriver,
  emptyPrototype,
  ok,
} from "@evolu/common";
import type {
  CreateSqliteDriver,
  EvoluError,
  Name,
  NativeSqlite,
  Task,
  UnknownError,
} from "@evolu/common";
import {
  createAppOwner,
  createEvoluDeps,
  createOwnerSecret,
  initSharedWorker,
  startDbWorker,
} from "@evolu/common/local-first";
import type {
  AppOwner,
  DbWorker,
  DbWorkerInit,
  Evolu,
  IndexesConfig,
  OwnerTransport,
  SharedWorker as CommonSharedWorker,
  SharedWorkerInput,
  SharedWorkerOutput,
} from "@evolu/common/local-first";

import { installEvoluNodePolyfills } from "../polyfill.ts";
import { bookmarkIndexes, bookmarkSchema } from "../schema.ts";
import type { BookmarkSchema } from "../schema.ts";
import { createNodeWasmSqliteDriver } from "../wasm-sqlite-driver.ts";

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

// @evolu/nodejs ships loadNativeSqlite without a subpath export, so the pinned
// driver deep-imports the dist file next to the resolved entry point. On
// platforms without a native prebuilt (e.g. Windows), fall back to the
// @evolu/sqlite-wasm Node.js SahPool driver.
const require = createRequire(import.meta.url);
const nodejsDistSrc = path.dirname(require.resolve("@evolu/nodejs"));
const nativeModule = (await import(
  pathToFileURL(path.join(nodejsDistSrc, "NativeSqlite.js")).href
)) as NodeNativeSqliteModule;

const hasNativeTarget =
  nativeModule.nativeSqliteTarget({
    arch: process.arch,
    isMusl: nativeModule.isMusl,
    platform: process.platform,
  }) !== null;

let nativeSqlite: NativeSqlite | null = null;

const createPinnedDriver = (sqliteDir: string): CreateSqliteDriver => {
  if (!hasNativeTarget) {
    return createNodeWasmSqliteDriver(sqliteDir);
  }
  return (name, options) => {
    const driver = createNativeSqliteDriver({
      databasePath: (databaseName) =>
        path.resolve(sqliteDir, `${databaseName}.db`),
      nativeSqlite: (nativeSqlite ??= nativeModule.loadNativeSqlite({
        rowPrototype: emptyPrototype,
      })),
    });
    return driver(name, options);
  };
};

const deleteDbFiles =
  (sqliteDir: string): ((name: Name) => Task<void, UnknownError>) =>
  (name) =>
  async () => {
    const suffixes = ["", "-journal", "-wal", "-shm"];
    await Promise.all([
      ...suffixes.map(async (suffix) => {
        await rm(path.resolve(sqliteDir, `${name}.db${suffix}`), {
          force: true,
        });
      }),
      rm(path.resolve(sqliteDir, `.${name}`), { force: true, recursive: true }),
    ]);
    return ok();
  };

const startEvoluInstance = async (options: {
  readonly appName: string;
  readonly appOwner: AppOwner;
  readonly schema: BookmarkSchema;
  readonly sqliteDir: string;
  readonly transports: readonly OwnerTransport[];
  readonly indexes?: IndexesConfig;
}): Promise<
  Evolu<BookmarkSchema> & {
    readonly dispose: () => Promise<void>;
    readonly errors: readonly EvoluError[];
  }
> => {
  const consoleStoreOutput = createConsoleStoreOutput();
  const console = createConsole({ level: "log", output: consoleStoreOutput });
  const lockManager = testCreateLockManager();
  const errors: EvoluError[] = [];

  const workerDeps = {
    console,
    consoleStoreOutputEntry: consoleStoreOutput.entry,
    createBroadcastChannel,
    createMessageChannel,
    createMessagePort,
    createSqliteDriver: createPinnedDriver(options.sqliteDir),
    createWebSocket,
    deleteDatabaseFiles: deleteDbFiles(options.sqliteDir),
    lockManager,
    xChaCha20Poly1305: createXChaCha20Poly1305(),
  };

  const createDbWorker = (): DbWorker =>
    createWorker<DbWorkerInit>((self) => {
      void createRun(workerDeps)(startDbWorker(self));
    });

  const createStoredWorker = (): CommonSharedWorker =>
    createSharedWorker<SharedWorkerInput, SharedWorkerOutput>((self) => {
      void createRun(workerDeps)(initSharedWorker(self));
    });

  const evoluDeps = createEvoluDeps({
    console,
    createBroadcastChannel,
    createDbWorker,
    createMessageChannel,
    createStoredWorker,
    // Evolu dep shapes require these exact callback forms.
    getDevicePersistence:
      /* oxlint-disable-next-line require-await -- dep signature is async */
      async () => "Persisted",
    lockManager,
    /* oxlint-disable-next-line no-empty-function -- dep wants a no-op reload */
    reloadApp: () => {},
  });

  const run = createRun(evoluDeps);
  evoluDeps.evoluError.subscribe(() => {
    const error = evoluDeps.evoluError.get();
    if (error) {
      errors.push(error);
    }
  });

  const evolu = await run.ok(
    createEvolu(options.schema, {
      appName: AppName.orThrow(options.appName),
      appOwner: options.appOwner,
      indexes: options.indexes,
      transports: options.transports.length > 0 ? options.transports : [],
    })
  );
  const dispose = async (): Promise<void> => {
    await evolu[Symbol.asyncDispose]();
    run[Symbol.dispose]();
    evoluDeps[Symbol.dispose]();
  };
  return Object.assign(evolu, { dispose, errors });
};

export interface TestClient {
  readonly evolu: Evolu<BookmarkSchema> & {
    readonly dispose: () => Promise<void>;
    readonly errors: readonly EvoluError[];
  };
  readonly sqliteDir: string;
  readonly dispose: () => Promise<void>;
}

export const createTestClient = async (label: string): Promise<TestClient> => {
  installEvoluNodePolyfills();
  const sqliteDir = await mkdtemp(
    path.join(tmpdir(), `linkrove-evolu-${label}-`)
  );
  const owner = createAppOwner(createOwnerSecret(createRunDefaultDeps()));
  const evolu = await startEvoluInstance({
    appName: "linkrove-schema-test",
    appOwner: owner,
    indexes: bookmarkIndexes,
    schema: bookmarkSchema,
    sqliteDir,
    transports: [],
  });
  return {
    dispose: async (): Promise<void> => {
      await evolu.dispose();
    },
    evolu,
    sqliteDir,
  };
};

/** Polls until check() passes or 10s elapse; mutations are async to the
 * query pipeline, so tests wait for visible state instead of sleeping. */
export const waitForRows = async (
  check: () => Promise<boolean>
): Promise<void> => {
  const deadline = Date.now() + 10_000;
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- bounded polling loop
    if (await check()) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error("rows did not settle within 10s");
    }
    // oxlint-disable-next-line promise/avoid-new, eslint/no-await-in-loop -- polling sleep
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
};
