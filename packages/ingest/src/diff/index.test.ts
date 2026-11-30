import {
  makeMappingKey,
  mintMappingId,
  mintNodeId,
} from "@bookmark/schema/ids";
import { normalizeUrl } from "@bookmark/schema/url";
import { describe, expect, it } from "vitest";

import type { CanonicalNode, MappingRow, ParsedNode } from "../types.ts";
import { treeDiff } from "./index.ts";

const BROWSER = "chrome";
const PROFILE = "client-1";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const bookmarkNode = (
  externalId: string,
  parentExternalId: string | null,
  title: string,
  url: string
): ParsedNode => ({
  externalId,
  index: 0,
  kind: "bookmark",
  parentExternalId,
  title,
  url,
});

const collectionNode = (
  externalId: string,
  parentExternalId: string | null,
  title: string
): ParsedNode => ({
  externalId,
  index: 0,
  kind: "collection",
  parentExternalId,
  title,
  url: null,
});

describe("add-only treeDiff", () => {
  it("adds unseen bookmarks and materializes only used ancestor collections", () => {
    const parsed: ParsedNode[] = [
      collectionNode("empty", null, "Empty Folder"),
      collectionNode("bar", null, "Bookmarks Bar"),
      collectionNode("work", "bar", "Work"),
      bookmarkNode("b1", "work", "Docs", "https://docs.example.com"),
    ];

    const result = treeDiff({
      browser: BROWSER,
      canonical: [],
      mappings: [],
      now: NOW,
      parsed,
      profile: PROFILE,
    });

    const tables = result.changes.map((c) => c.table);
    expect(tables).toEqual([
      "mapping",
      "collection",
      "mapping",
      "collection",
      "mapping",
      "bookmark",
    ]);
    const collectionNames = result.changes
      .filter((c) => c.table === "collection")
      .map((c) => c.values.name);
    expect(collectionNames).toEqual(["Bookmarks Bar", "Work"]);
    expect(result.skippedCount).toBe(0);
  });

  it("deduplicates by normalized URL across browsers and tombstones", () => {
    const url = "https://EXAMPLE.com/?utm_source=x";
    const canonical: CanonicalNode[] = [
      {
        deletedAt: NOW,
        id: mintNodeId("other:client:99"),
        kind: "bookmark",
        parentId: null,
        title: "Existing",
        url: "https://example.com/",
        urlNormalized: normalizeUrl("https://example.com/"),
      },
    ];

    const result = treeDiff({
      browser: BROWSER,
      canonical,
      mappings: [],
      now: NOW,
      parsed: [
        collectionNode("unused", null, "Unused Folder"),
        bookmarkNode("b1", "unused", "Dup", url),
      ],
      profile: PROFILE,
    });

    expect(result.changes).toEqual([]);
    expect(result.skippedCount).toBe(1);
  });

  it("does not re-import already mapped bookmarks even if edited or deleted", () => {
    const key = makeMappingKey(BROWSER, PROFILE, "b1");
    const mappings: MappingRow[] = [
      {
        id: mintMappingId(key),
        key,
        lastSeenAt: NOW,
        nodeId: mintNodeId(key),
      },
    ];

    const result = treeDiff({
      browser: BROWSER,
      canonical: [],
      mappings,
      now: NOW,
      parsed: [
        bookmarkNode("b1", null, "Renamed in Chrome", "https://new.example"),
      ],
      profile: PROFILE,
    });

    expect(result.changes).toEqual([]);
    expect(result.skippedCount).toBe(1);
  });

  it("places bookmarks at root if their mapped collection is Archived", () => {
    const colKey = makeMappingKey(BROWSER, PROFILE, "f1");
    const colId = mintNodeId(colKey);
    const mappings: MappingRow[] = [
      {
        id: mintMappingId(colKey),
        key: colKey,
        lastSeenAt: NOW,
        nodeId: colId,
      },
    ];
    const canonical: CanonicalNode[] = [
      {
        deletedAt: NOW,
        id: colId,
        kind: "collection",
        parentId: null,
        title: "Old Folder",
        url: null,
        urlNormalized: null,
      },
    ];

    const result = treeDiff({
      browser: BROWSER,
      canonical,
      mappings,
      now: NOW,
      parsed: [bookmarkNode("b1", "f1", "New", "https://fresh.example")],
      profile: PROFILE,
    });

    const bm = result.changes.find((c) => c.table === "bookmark");
    expect(bm?.table).toBe("bookmark");
    if (bm?.table === "bookmark") {
      expect(bm.values.parentId).toBeNull();
    }
  });
});
