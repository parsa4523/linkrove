// Reproduces the app's EvoluRelay.createRelayResources outside Electron to
// capture the real failure shape. Mirrors packages/server-core evolu-relay.ts.
import { mkdirSync } from "node:fs";

const dbDir =
  process.env.REPRO_DB_DIR ??
  `${process.env.HOME}/Library/Application Support/@bookmark/desktop`;
const port = Number(process.env.REPRO_PORT ?? 49_873);
mkdirSync(dbDir, { recursive: true });

const installMapMethod = (ctor, name, method) => {
  if (typeof ctor.prototype[name] === "function") return;
  Object.defineProperty(ctor.prototype, name, {
    value: method,
    writable: true,
    configurable: true,
    enumerable: false,
  });
};
const mapGetOrInsert = function (key, value) {
  if (!this.has(key)) this.set(key, value);
  return this.get(key);
};
const mapGetOrInsertComputed = function (key, callbackfn) {
  if (!this.has(key)) this.set(key, callbackfn(key));
  return this.get(key);
};
installMapMethod(Map, "getOrInsert", mapGetOrInsert);
installMapMethod(Map, "getOrInsertComputed", mapGetOrInsertComputed);
installMapMethod(WeakMap, "getOrInsert", mapGetOrInsert);
installMapMethod(WeakMap, "getOrInsertComputed", mapGetOrInsertComputed);

const allowed = new Set<string>();

const { createRelay, createRelayDeps } = await import("@evolu/nodejs");
const evolu = await import("@evolu/common");
const { createNativeSqliteDriver, createRun, emptyPrototype, Name, Port } =
  evolu;
const { loadNativeSqlite } = await import(
  `${new URL(".", import.meta.url).href}../node_modules/@evolu/nodejs/dist/src/NativeSqlite.js`
);

let nativeSqlite = null;
const isAlreadyExistsError = (error) =>
  error instanceof Error &&
  typeof error.cause === "object" &&
  error.cause !== null &&
  error.cause.type === "SqliteError" &&
  / already exists$/u.test(error.message);
const tolerate = (db) =>
  new Proxy(db, {
    get(target, property, receiver) {
      if (property !== "run") return Reflect.get(target, property, receiver);
      return function runOverlay(sql, parameters) {
        try {
          return target.run(sql, parameters);
        } catch (error) {
          if (isAlreadyExistsError(error)) return 0;
          throw error;
        }
      };
    },
  });
const tolerateOnOpen = (native) =>
  new Proxy(native, {
    get(target, property, receiver) {
      if (
        property !== "openFile" &&
        property !== "openMemory" &&
        property !== "openEncryptedFile"
      ) {
        return Reflect.get(target, property, receiver);
      }
      const open = Reflect.get(target, property, receiver);
      return (...args) => tolerate(open.apply(target, args));
    },
  });
const createSqliteDriver = (name, options) => {
  const driver = createNativeSqliteDriver({
    databasePath: (databaseName) => `${dbDir}/${String(databaseName)}.db`,
    nativeSqlite: (nativeSqlite ??= tolerateOnOpen(
      loadNativeSqlite({
        rowPrototype: emptyPrototype,
      })
    )),
  });
  return driver(name, options);
};

const run = createRun({ ...createRelayDeps(), createSqliteDriver });
try {
  const relay = await run.ok(
    createRelay({
      isOwnerAllowed: (ownerId) => allowed.has(ownerId),
      isOwnerWithinQuota: () => true,
      name: Name.orThrow("evolu-relay"),
      port: Port.orThrow(port),
    })
  );
  console.log(`REPRO_OK listening on ${relay.port}`);
} catch (error) {
  console.log("REPRO_FAIL raw:", error);
  console.log("REPRO_FAIL typeof:", typeof error);
  console.log(
    "REPRO_FAIL own props:",
    JSON.stringify(error, Object.getOwnPropertyNames(error), 2)
  );
  console.log("REPRO_FAIL message:", error?.message, "name:", error?.name);
  console.log("REPRO_FAIL stack:", error?.stack);
  console.log("REPRO_FAIL cause:", error?.cause);
} finally {
  run[Symbol.dispose]?.();
}
