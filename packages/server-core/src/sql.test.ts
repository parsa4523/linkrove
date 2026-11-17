// SqliteCore tests: meta kv, eventlog insert/head/pagination, page-metadata
// cache, driver surface — all against an in-memory better-sqlite3 database.
import type { PageMetadata } from "@bookmark/extension-protocol";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import {
  eventlogTableName,
  makeSqliteCore,
  PAGE_METADATA_TTL_MS,
} from "./sql.ts";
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

  describe("page metadata cache", () => {
    const meta: PageMetadata = {
      description: "A spec-compliant renderer",
      image: "https://example.com/cover.png",
      logo: "https://example.com/icon.png",
      title: "Example",
    };
    const NOW = 1_700_000_000_000;

    it("roundtrips a row", () => {
      const core = makeCore();
      core.init();
      expect(core.pageMetadataGet("https://example.com", NOW)).toBeNull();
      core.pageMetadataSet("https://example.com", meta, NOW);
      expect(core.pageMetadataGet("https://example.com", NOW)).toEqual({
        description: "A spec-compliant renderer",
        fetchedAt: NOW,
        image: "https://example.com/cover.png",
        logo: "https://example.com/icon.png",
        title: "Example",
      });
    });

    it("returns null for stale rows (lazy TTL expiry)", () => {
      const core = makeCore();
      core.init();
      core.pageMetadataSet("https://example.com", meta, NOW);
      expect(
        core.pageMetadataGet("https://example.com", NOW + PAGE_METADATA_TTL_MS)
      ).toBeNull();
      // Just inside the TTL still hits.
      expect(
        core.pageMetadataGet(
          "https://example.com",
          NOW + PAGE_METADATA_TTL_MS - 1
        )
      ).not.toBeNull();
    });

    it("upserts overwrite fetchedAt and fields", () => {
      const core = makeCore();
      core.init();
      core.pageMetadataSet("https://example.com", meta, NOW);
      const fresh: PageMetadata = {
        description: null,
        image: null,
        logo: null,
        title: "Renamed",
      };
      core.pageMetadataSet("https://example.com", fresh, NOW + 1000);
      expect(core.pageMetadataGet("https://example.com", NOW + 1000)).toEqual({
        description: null,
        fetchedAt: NOW + 1000,
        image: null,
        logo: null,
        title: "Renamed",
      });
    });

    it("caches all-null (negative) rows so bot walls stop refetching", () => {
      const core = makeCore();
      core.init();
      core.pageMetadataSet(
        "https://walled.example.com",
        { description: null, image: null, logo: null, title: null },
        NOW
      );
      expect(
        core.pageMetadataGet("https://walled.example.com", NOW)
      ).not.toBeNull();
    });
  });

  describe("capture tables", () => {
    const NOW = 1_700_000_000_000;

    it("image_blob roundtrips and upserts", () => {
      const core = makeCore();
      core.init();
      expect(core.imageBlobGet("ab12")).toBeNull();
      core.imageBlobSet("ab12", "image/png", 42, NOW);
      expect(core.imageBlobGet("ab12")).toEqual({
        byteSize: 42,
        capturedAt: NOW,
        contentHash: "ab12",
        mime: "image/png",
      });
      core.imageBlobSet("ab12", "image/jpeg", 43, NOW + 1);
      expect(core.imageBlobGet("ab12")?.mime).toBe("image/jpeg");
    });

    it("image_capture captured rows upsert and clear failure fields", () => {
      const core = makeCore();
      core.init();
      expect(core.imageCaptureGet("https://cdn.example.com/a.png")).toBeNull();
      core.imageCaptureSetFailed(
        "https://cdn.example.com/a.png",
        "cover",
        "unreachable",
        NOW
      );
      expect(core.imageCaptureGet("https://cdn.example.com/a.png")).toEqual({
        contentHash: null,
        failedAt: NOW,
        failedReason: "unreachable",
        kind: "cover",
        mime: null,
        updatedAt: NOW,
      });
      core.imageCaptureSetCaptured(
        "https://cdn.example.com/a.png",
        "cover",
        "hash-1",
        "image/png",
        NOW + 1
      );
      expect(core.imageCaptureGet("https://cdn.example.com/a.png")).toEqual({
        contentHash: "hash-1",
        failedAt: null,
        failedReason: null,
        kind: "cover",
        mime: "image/png",
        updatedAt: NOW + 1,
      });
    });

    it("image_capture failure rows clear success fields", () => {
      const core = makeCore();
      core.init();
      core.imageCaptureSetCaptured(
        "https://cdn.example.com/b.png",
        "icon",
        "hash-2",
        "image/png",
        NOW
      );
      core.imageCaptureSetFailed(
        "https://cdn.example.com/b.png",
        "icon",
        "not-image",
        NOW + 1
      );
      expect(core.imageCaptureGet("https://cdn.example.com/b.png")).toEqual({
        contentHash: null,
        failedAt: NOW + 1,
        failedReason: "not-image",
        kind: "icon",
        mime: null,
        updatedAt: NOW + 1,
      });
    });

    it("page_cover roundtrips and upserts", () => {
      const core = makeCore();
      core.init();
      expect(core.pageCoverGet("https://example.com/post")).toBeNull();
      core.pageCoverSet(
        "https://example.com/post",
        "https://cdn.example.com/cover.png",
        "hash-3",
        "opengraph",
        NOW
      );
      expect(core.pageCoverGet("https://example.com/post")).toEqual({
        contentHash: "hash-3",
        pageUrl: "https://example.com/post",
        remoteUrl: "https://cdn.example.com/cover.png",
        source: "opengraph",
        updatedAt: NOW,
      });
      core.pageCoverSet(
        "https://example.com/post",
        "https://cdn.example.com/other.png",
        "hash-4",
        "youtube",
        NOW + 1
      );
      expect(core.pageCoverGet("https://example.com/post")?.source).toBe(
        "youtube"
      );
    });
  });
});
