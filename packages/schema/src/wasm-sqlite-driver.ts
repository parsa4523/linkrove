// Node.js persistent SqliteDriver backed by @evolu/sqlite-wasm + SahPool over
// node:fs. Provides Evolu's SQLite core (including evolu_skiplist_* functions
// and SQLCipher encryption) on platforms where @evolu/nodejs ships no native
// addon (such as Windows).
import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  CreateSqliteDriver,
  Result,
  SqliteDriver,
  SqliteQueryParameters,
} from "@evolu/common";
import type {
  OpfsDirectoryHandle,
  OpfsFileHandle,
  OpfsRoot,
  OpfsSyncAccessHandle,
} from "@evolu/sqlite-wasm";

const createNodeSyncAccessHandle = (filePath: string): OpfsSyncAccessHandle => {
  const fd = openSync(filePath, "r+");
  let closed = false;

  return {
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      closeSync(fd);
    },
    flush: () => {
      fsyncSync(fd);
    },
    getSize: () => fstatSync(fd).size,
    read: (buffer, options) => {
      if (buffer.byteLength === 0) {
        return 0;
      }
      return readSync(fd, buffer, 0, buffer.byteLength, options.at);
    },
    truncate: (newSize) => {
      ftruncateSync(fd, newSize);
    },
    write: (buffer, options) => {
      let totalWritten = 0;
      while (totalWritten < buffer.byteLength) {
        const written = writeSync(
          fd,
          buffer,
          totalWritten,
          buffer.byteLength - totalWritten,
          options.at + totalWritten
        );
        if (written <= 0) {
          break;
        }
        totalWritten += written;
      }
      return totalWritten;
    },
  };
};

const createNodeFileHandle = (
  name: string,
  filePath: string
): OpfsFileHandle => ({
  createSyncAccessHandle: () =>
    Promise.resolve(createNodeSyncAccessHandle(filePath)),
  kind: "file",
  name,
});

const createNodeDirectoryHandle = (dirPath: string): OpfsDirectoryHandle => ({
  getDirectoryHandle: (name) => {
    const childPath = path.join(dirPath, name);
    mkdirSync(childPath, { recursive: true });
    return Promise.resolve(createNodeDirectoryHandle(childPath));
  },
  getFileHandle: (name) => {
    const filePath = path.join(dirPath, name);
    const fd = openSync(filePath, "a");
    closeSync(fd);
    return Promise.resolve(createNodeFileHandle(name, filePath));
  },
  kind: "directory",
  values: async function* values() {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const childPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        yield createNodeDirectoryHandle(childPath);
      } else if (entry.isFile()) {
        yield createNodeFileHandle(entry.name, childPath);
      }
    }
  },
});

export const createNodeFsOpfsRoot = (rootDir: string): OpfsRoot => ({
  getDirectory: () => {
    mkdirSync(rootDir, { recursive: true });
    return Promise.resolve(createNodeDirectoryHandle(rootDir));
  },
});

const getOrThrowWithMessage = <T, E extends { readonly type: string }>(
  result: Result<T, E>
): T => {
  if (result.ok) {
    return result.value;
  }
  const { error } = result;
  const message =
    "message" in error && typeof error.message === "string"
      ? error.message
      : error.type;
  throw new Error(message, { cause: error });
};

let cachedWasmBytes: Uint8Array<ArrayBuffer> | null = null;

const loadWasmBytes = (wasmUrl: URL): Uint8Array<ArrayBuffer> => {
  if (cachedWasmBytes === null) {
    const raw = readFileSync(fileURLToPath(wasmUrl));
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    cachedWasmBytes = copy;
  }
  return cachedWasmBytes;
};

/**
 * Builds a persistent Evolu `CreateSqliteDriver` backed by `@evolu/sqlite-wasm`
 * and a `node:fs` SahPool under `dbDir` (`.<name>/.opaque/...`).
 */
export const createNodeWasmSqliteDriver = (
  dbDir: string
): CreateSqliteDriver => {
  const opfsRoot = createNodeFsOpfsRoot(dbDir);

  return (name, options) => async (run) => {
    const [{ createConsole, createRandomBytes, disposable, ok }, wasm] =
      await Promise.all([
        import("@evolu/common"),
        import("@evolu/sqlite-wasm"),
      ]);

    const wasmBytes = loadWasmBytes(wasm.sqliteWasmUrl);
    const wasmDeps = {
      console: createConsole(),
      randomBytes: createRandomBytes(),
      reportDefect: (defect: unknown) => {
        throw defect instanceof Error
          ? defect
          : new Error(String(defect), { cause: defect });
      },
      time: run.deps.time,
    };

    const sqliteWasm = getOrThrowWithMessage(
      await run(wasm.createSqliteWasm(wasmBytes), wasmDeps)
    );
    const databaseDeps = { opfsRoot, sqliteWasm };
    const databasePath = wasm.SqliteVfsPath.orThrow("/evolu1.db");

    let deleteDatabaseFile = false;
    const disposer = new DisposableStack();

    try {
      const openPool = async () => {
        const pool = disposer.use(
          getOrThrowWithMessage(
            await run(
              wasm.openSahPool({
                directory: [wasm.OpfsName.orThrow(`.${name}`)],
              }),
              databaseDeps
            )
          )
        );
        disposer.defer(() => {
          if (deleteDatabaseFile) {
            getOrThrowWithMessage(pool.unlink(databasePath));
          }
        });
        return pool;
      };

      const openDatabase = async () => {
        if (options?.mode === "memory") {
          return wasm.createSqliteDatabase(databaseDeps)({ type: "Memory" });
        }
        if (options?.mode === "encrypted") {
          return wasm.createSqliteDatabase(databaseDeps)({
            key: options.encryptionKey,
            path: databasePath,
            type: "EncryptedFile",
            vfs: await openPool(),
          });
        }
        return wasm.createSqliteDatabase(databaseDeps)({
          path: databasePath,
          type: "File",
          vfs: await openPool(),
        });
      };

      const database = disposer.use(
        getOrThrowWithMessage(await openDatabase())
      );

      const statements = new Set<Disposable>();
      disposer.defer(() => {
        for (const statement of statements) {
          statement[Symbol.dispose]();
        }
        statements.clear();
      });

      const disposables = disposer.move();

      const driver: SqliteDriver = {
        [Symbol.dispose]: () => {
          disposables.dispose();
        },
        deleteDatabase: () => {
          deleteDatabaseFile = true;
          disposables.dispose();
        },
        exec: (query) =>
          getOrThrowWithMessage(database.run(query.sql, query.parameters)),
        export: () => getOrThrowWithMessage(database.export()),
        iterate: (query, onRow) => {
          getOrThrowWithMessage(
            database.iterate(query.sql, query.parameters, onRow)
          );
        },
        prepare: (sql) => {
          const stmtDisposer = new DisposableStack();
          try {
            const prepared = stmtDisposer.use(
              getOrThrowWithMessage(database.prepare(sql))
            );
            const statement = disposable(
              {
                exec: (parameters: SqliteQueryParameters) =>
                  getOrThrowWithMessage(prepared.run(parameters)),
              },
              stmtDisposer.move()
            );
            statements.add(statement);
            const originalDispose = statement[Symbol.dispose].bind(statement);
            return {
              [Symbol.dispose]: () => {
                statements.delete(statement);
                originalDispose();
              },
              exec: statement.exec,
            };
          } catch (error) {
            stmtDisposer.dispose();
            throw error;
          }
        },
      };

      return ok(driver);
    } catch (error) {
      disposer.dispose();
      throw error;
    }
  };
};
