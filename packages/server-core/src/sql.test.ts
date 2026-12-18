// SqliteCore tests: the desktop capture-cache tables (page metadata, image
// blob, image capture, page cover) against an in-memory better-sqlite3 db.
import type { PageMetadata } from "@linkrove/extension-protocol";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { makeSqliteCore, PAGE_METADATA_TTL_MS } from "./sql.ts";
import type { SqliteCore } from "./sql.ts";

const makeCore = (): SqliteCore => makeSqliteCore(new Database(":memory:"));

describe("makeSqliteCore", () => {
  it("init is idempotent", () => {
    const core = makeCore();
    core.init();
    expect(() => core.init()).not.toThrow();
  });

  it("init creates exactly the four capture-cache tables", () => {
    const db = new Database(":memory:");
    makeSqliteCore(db).init();
    const tables = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all() as { name: string }[]
    ).map((table) => table.name);
    expect(tables).toEqual([
      "image_blob",
      "image_capture",
      "page_cover",
      "page_metadata",
      "site_favicon",
    ]);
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

    it("persists rich metadata and upgrades legacy page_metadata tables safely", () => {
      const db = new Database(":memory:");
      db.exec(
        "CREATE TABLE page_metadata (url TEXT PRIMARY KEY, title TEXT, description TEXT, image TEXT, logo TEXT, fetched_at INTEGER NOT NULL)"
      );
      const core = makeSqliteCore(db);
      core.init();
      const rich = {
        authorAvatar: "https://pbs.twimg.com/avatar.jpg",
        authorHandle: "@vinoth",
        authorName: "Vinoth",
        duration: null,
        forks: null,
        language: null,
        mediaImages: ["https://pbs.twimg.com/media/1.png"],
        price: null,
        stars: null,
        text: "iMessage icon in blue is kinda cute",
      };
      core.pageMetadataSet(
        "https://x.com/vinoth/status/1",
        {
          description: null,
          image: "https://pbs.twimg.com/media/1.png",
          logo: null,
          rich,
          title: "Post",
        },
        NOW
      );
      expect(
        core.pageMetadataGet("https://x.com/vinoth/status/1", NOW)
      ).toEqual({
        description: null,
        fetchedAt: NOW,
        image: "https://pbs.twimg.com/media/1.png",
        logo: null,
        rich,
        title: "Post",
      });
    });

    it("ignores invalid rich_json payloads that fail RichPageMetadataSchema", () => {
      const db = new Database(":memory:");
      const core = makeSqliteCore(db);
      db.prepare(
        "INSERT INTO page_metadata (description, fetched_at, image, logo, rich_json, title, url) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).run(
        null,
        NOW,
        null,
        null,
        JSON.stringify({ invalid: true }),
        "BadRich",
        "https://bad.example.com"
      );
      expect(core.pageMetadataGet("https://bad.example.com", NOW)).toEqual({
        description: null,
        fetchedAt: NOW,
        image: null,
        logo: null,
        title: "BadRich",
      });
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

    it("site_favicon roundtrips and upserts", () => {
      const core = makeCore();
      core.init();
      expect(core.siteFaviconGet("example.com")).toBeNull();
      core.siteFaviconSet(
        "example.com",
        "https://example.com/favicon.ico",
        "hash-5",
        NOW
      );
      expect(core.siteFaviconGet("example.com")).toEqual({
        contentHash: "hash-5",
        host: "example.com",
        remoteUrl: "https://example.com/favicon.ico",
        tier: 0,
        updatedAt: NOW,
      });
      core.siteFaviconSet(
        "example.com",
        "https://example.com/favicon.svg",
        "hash-6",
        NOW + 1,
        1
      );
      expect(core.siteFaviconGet("example.com")).toEqual({
        contentHash: "hash-6",
        host: "example.com",
        remoteUrl: "https://example.com/favicon.svg",
        tier: 1,
        updatedAt: NOW + 1,
      });
    });
  });
});
