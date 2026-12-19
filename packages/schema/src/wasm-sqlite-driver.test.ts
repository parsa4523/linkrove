import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { Name, createRun, createSqlite, ok, sql } from "@evolu/common";
import {
  createBaseSqliteStorageTables,
  createRelayStorageTables,
} from "@evolu/common/local-first";
import { describe, expect, it } from "vitest";

import { installEvoluNodePolyfills } from "./polyfill.ts";
import { createNodeWasmSqliteDriver } from "./wasm-sqlite-driver.ts";

describe("createNodeWasmSqliteDriver", () => {
  it("persists rows and exposes Evolu skiplist SQL functions across reopen", async () => {
    installEvoluNodePolyfills();

    const dir = await mkdtemp(path.join(tmpdir(), "linkrove-wasm-driver-"));
    const dbName = Name.orThrow("evolu-relay");
    const ownerId = new Uint8Array(16).fill(7);
    const timestamp = new Uint8Array(16).fill(1);

    try {
      const run1 = createRun({
        createSqliteDriver: createNodeWasmSqliteDriver(dir),
      });
      try {
        const sqlite1 = await run1.ok(createSqlite(dbName));
        try {
          const deps = { ...run1.deps, sqlite: sqlite1 };
          createBaseSqliteStorageTables(deps);
          createRelayStorageTables(deps);

          const inserted = sqlite1.transaction(() =>
            ok(
              sqlite1.exec(sql`
                select evolu_skiplist_insert(${ownerId}, ${timestamp}, 1) as inserted;
              `)
            )
          );
          expect(inserted.ok).toBe(true);
          if (inserted.ok) {
            expect(inserted.value.rows[0]?.inserted).toBe(1);
          }

          const size = sqlite1.exec(sql`
            select evolu_skiplist_size(${ownerId}) as size;
          `);
          expect(size.rows[0]?.size).toBe(1);
        } finally {
          await sqlite1[Symbol.asyncDispose]();
        }
      } finally {
        run1[Symbol.dispose]();
      }

      const run2 = createRun({
        createSqliteDriver: createNodeWasmSqliteDriver(dir),
      });
      try {
        const sqlite2 = await run2.ok(createSqlite(dbName));
        try {
          const size = sqlite2.exec(sql`
            select evolu_skiplist_size(${ownerId}) as size;
          `);
          expect(size.rows[0]?.size).toBe(1);
        } finally {
          await sqlite2[Symbol.asyncDispose]();
        }
      } finally {
        run2[Symbol.dispose]();
      }
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});
