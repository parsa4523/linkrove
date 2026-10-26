// SqliteCore tests: meta kv, eventlog insert/head/pagination, driver surface —
// all against an in-memory better-sqlite3 database.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { eventlogTableName, makeSqliteCore } from "./sql.ts";
import type { RelayEventRow, SqliteCore } from "./sql.ts";

const makeCore = (): SqliteCore => makeSqliteCore(new Database(":memory:"));

const row = (seqNum: number, clientId = "client-1"): RelayEventRow => ({
  args: { seqNum },
  clientId,
  name: "bookmarkNodeUpserted",
  parentSeqNum: seqNum - 1,
  seqNum,
  sessionId: "session-1",
});

describe("eventlogTableName", () => {
  it("prefixes the store id", () => {
    expect(eventlogTableName("bookmarks")).toBe("eventlog_v1_bookmarks");
  });

  it("rejects table-unsafe store ids", () => {
    expect(() => eventlogTableName("bookmarks; DROP TABLE meta")).toThrow();
    expect(() => eventlogTableName("")).toThrow();
  });
});

describe("makeSqliteCore", () => {
  it("init prepares the meta kv without failing twice", () => {
    const core = makeCore();
    core.init();
    expect(() => core.init()).not.toThrow();
  });

  it("metaGet/metaSet round trip and upsert", () => {
    const core = makeCore();
    core.init();
    expect(core.metaGet("backendId")).toBeNull();
    core.metaSet("backendId", "one");
    expect(core.metaGet("backendId")).toBe("one");
    core.metaSet("backendId", "two");
    expect(core.metaGet("backendId")).toBe("two");
  });

  it("head is -1 for a fresh store and advances after inserts", () => {
    const core = makeCore();
    core.init();
    expect(core.head("bookmarks")).toBe(-1);
    core.insertEvents("bookmarks", [row(0), row(1)]);
    expect(core.head("bookmarks")).toBe(1);
  });

  it("insertEvents persists rows and parses args back to JSON", () => {
    const core = makeCore();
    core.init();
    const inserted = core.insertEvents("bookmarks", [row(0), row(1), row(2)]);
    expect(inserted).toBe(3);
    const events = core.eventsSince("bookmarks", -1, 100);
    expect(events.map((event) => event.seqNum)).toEqual([0, 1, 2]);
    expect(events[1]?.name).toBe("bookmarkNodeUpserted");
    expect(events[1]?.args).toEqual({ seqNum: 1 });
    expect(events[1]?.parentSeqNum).toBe(0);
  });

  it("insertEvents is idempotent on duplicate seqNums (replace)", () => {
    const core = makeCore();
    core.init();
    core.insertEvents("bookmarks", [row(0)]);
    core.insertEvents("bookmarks", [{ ...row(0), name: "replaced" }]);
    const events = core.eventsSince("bookmarks", -1, 100);
    expect(events).toHaveLength(1);
    expect(events[0]?.name).toBe("replaced");
  });

  it("eventsSince paginates from a cursor with a limit", () => {
    const core = makeCore();
    core.init();
    core.insertEvents("bookmarks", [row(0), row(1), row(2), row(3)]);
    expect(
      core.eventsSince("bookmarks", -1, 2).map((event) => event.seqNum)
    ).toEqual([0, 1]);
    expect(
      core.eventsSince("bookmarks", 1, 2).map((event) => event.seqNum)
    ).toEqual([2, 3]);
    expect(core.eventsSince("bookmarks", 3, 500)).toEqual([]);
  });

  it("keeps stores isolated by storeId", () => {
    const core = makeCore();
    core.init();
    core.insertEvents("bookmarks", [row(0)]);
    core.insertEvents("other", [{ ...row(0), clientId: "client-2" }]);
    expect(core.head("bookmarks")).toBe(0);
    expect(core.head("other")).toBe(0);
    expect(core.eventsSince("other", -1, 10)[0]?.clientId).toBe("client-2");
  });

  it("driver exposes prepare/run/all/transaction", () => {
    const core = makeCore();
    core.init();
    const driver = core.driver();
    driver.transaction(() => {
      driver.run("INSERT INTO meta (key, value) VALUES (?, ?)", "k", "v");
    });
    const rows = driver.all("SELECT value FROM meta WHERE key = ?", "k");
    expect(rows[0]?.value).toBe("v");
    const statement = driver.prepare("SELECT value FROM meta WHERE key = ?");
    expect(statement.get("k")?.value).toBe("v");
  });
});
