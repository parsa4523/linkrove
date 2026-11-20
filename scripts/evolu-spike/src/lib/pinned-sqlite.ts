// Pins Evolu SQLite databases under a chosen directory without chdir.
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { createNativeSqliteDriver, emptyPrototype, ok } from "@evolu/common";
import type {
  CreateSqliteDriver,
  Name,
  Task,
  UnknownError,
} from "@evolu/common/local-first";
import type { NativeSqlite } from "@evolu/nodejs";

// @evolu/nodejs ships loadNativeSqlite without a subpath export, so the pinned
// driver deep-imports the dist file next to the resolved entry point.
const require = createRequire(import.meta.url);
const nodejsDistSrc = dirname(require.resolve("@evolu/nodejs"));
const { loadNativeSqlite } = await import(
  pathToFileURL(join(nodejsDistSrc, "NativeSqlite.js")).href
);

let nativeSqlite: NativeSqlite | null = null;

export const createPinnedDriver =
  (sqliteDir: string): CreateSqliteDriver =>
  (name, options) => {
    const driver = createNativeSqliteDriver({
      databasePath: (databaseName) => resolve(sqliteDir, `${databaseName}.db`),
      nativeSqlite: (nativeSqlite ??= loadNativeSqlite({
        rowPrototype: emptyPrototype,
      })),
    });
    return driver(name, options);
  };

export const deleteDbFiles =
  (sqliteDir: string): ((name: Name) => Task<void, UnknownError>) =>
  (name) =>
  async () => {
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      await rm(resolve(sqliteDir, `${name}.db${suffix}`), { force: true });
    }
    return ok();
  };
