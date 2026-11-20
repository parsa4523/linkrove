// In-process Evolu client for Node.js: memory worker pairs, native SQLite addon.
import { inspect } from "node:util";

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
  createSharedWorker,
  createWorker,
  createXChaCha20Poly1305,
  testCreateLockManager,
} from "@evolu/common";
import {
  createEvoluDeps,
  initSharedWorker,
  startDbWorker,
} from "@evolu/common/local-first";
import type {
  AppOwner,
  DbWorker,
  DbWorkerInit,
  Evolu,
  EvoluError,
  EvoluSchema,
  IndexesConfig,
  OwnerTransport,
  SharedWorker as CommonSharedWorker,
  SharedWorkerInput,
  SharedWorkerOutput,
} from "@evolu/common/local-first";
import { installPolyfills } from "@evolu/common/polyfills";

import { createPinnedDriver, deleteDbFiles } from "./pinned-sqlite.ts";

export interface NodeClientOptions {
  readonly appName: string;
  readonly schema: EvoluSchema;
  readonly appOwner: AppOwner;
  readonly transports: readonly OwnerTransport[] | undefined;
  readonly sqliteDir: string;
  readonly indexes?: IndexesConfig;
}
export const startNodeClient = async (
  options: NodeClientOptions
): Promise<
  Evolu<EvoluSchema> & {
    readonly dispose: () => Promise<void>;
    readonly errors: readonly EvoluError[];
  }
> => {
  installPolyfills();
  const consoleStoreOutput = createConsoleStoreOutput();
  const console = createConsole({ level: "log", output: consoleStoreOutput });
  const printEntry = (args: readonly unknown[]): void => {
    const text = args
      .map((arg) =>
        typeof arg === "string" ? arg : inspect(arg, { depth: 3 })
      )
      .join(" ");
    process.stdout.write(`[evolu] ${text}\n`);
  };
  consoleStoreOutput.entry.subscribe((entry) => {
    if (entry && entry.method !== "debug") {
      printEntry(entry.args);
    }
  });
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
    getDevicePersistence: async () => "Persisted",
    lockManager,
    reloadApp: () => {},
    xChaCha20Poly1305: createXChaCha20Poly1305(),
  });

  const run = createRun(evoluDeps);
  evoluDeps.evoluError.subscribe((error) => {
    if (error) {
      errors.push(error);
    }
  });
  const evolu = await run.orThrow(
    createEvolu(options.schema, {
      appName: AppName.orThrow(options.appName),
      appOwner: options.appOwner,
      ...(options.transports &&
        options.transports.length > 0 && {
          transports: options.transports,
        }),
      ...(options.indexes && { indexes: options.indexes }),
    })
  );
  const dispose = async (): Promise<void> => {
    await evolu[Symbol.asyncDispose]();
    run[Symbol.dispose]();
    evoluDeps[Symbol.dispose]();
  };
  return Object.assign(evolu, { dispose, errors });
};
