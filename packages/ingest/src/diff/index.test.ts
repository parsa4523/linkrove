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

  it("trims after clamping when a space lands on the max-length boundary", () => {
    const colBoundaryTitle = `${"c".repeat(199)} trailing`;
    const bmBoundaryTitle = `${"b".repeat(999)} trailing`;
    const result = treeDiff({
      browser: BROWSER,
      canonical: [],
      mappings: [],
      now: NOW,
      parsed: [
        collectionNode("f1", null, colBoundaryTitle),
        bookmarkNode("b1", "f1", bmBoundaryTitle, "https://boundary.example"),
      ],
      profile: PROFILE,
    });

    const col = result.changes.find((c) => c.table === "collection");
    const bm = result.changes.find((c) => c.table === "bookmark");
    expect(col?.table).toBe("collection");
    if (col?.table === "collection") {
      expect(col.values.name).toBe("c".repeat(199));
    }
    expect(bm?.table).toBe("bookmark");
    if (bm?.table === "bookmark") {
      expect(bm.values.title).toBe("b".repeat(999));
    }
  });

  it("clamps overlong externalId, browser, profile, and mappingKey without throwing", () => {
    const hugeExternalId = "x".repeat(1500);
    const hugeBrowser = "b".repeat(80);
    const hugeProfile = "p".repeat(150);
    const result = treeDiff({
      browser: hugeBrowser,
      canonical: [],
      mappings: [],
      now: NOW,
      parsed: [
        collectionNode(`col-${hugeExternalId}`, null, "Deep"),
        bookmarkNode(
          hugeExternalId,
          `col-${hugeExternalId}`,
          "Overlong",
          "https://overlong.example"
        ),
      ],
      profile: hugeProfile,
    });

    const bm = result.changes.find((c) => c.table === "bookmark");
    const mapping = result.changes.find((c) => c.table === "mapping");
    expect(bm?.table).toBe("bookmark");
    if (bm?.table === "bookmark") {
      expect(bm.values.externalId?.length).toBe(1000);
      expect(bm.values.sourceBrowser?.length).toBe(50);
      expect(bm.values.sourceProfile?.length).toBe(100);
    }
    expect(mapping?.table).toBe("mapping");
    if (mapping?.table === "mapping") {
      expect(mapping.values.key?.length).toBe(1200);
    }
  });

  it("places bookmarks at root when an ancestor (grandparent) collection is Archived", () => {
    const gpKey = makeMappingKey(BROWSER, PROFILE, "gp");
    const parentKey = makeMappingKey(BROWSER, PROFILE, "parent");
    const gpId = mintNodeId(gpKey);
    const parentId = mintNodeId(parentKey);
    const mappings: MappingRow[] = [
      { id: mintMappingId(gpKey), key: gpKey, lastSeenAt: NOW, nodeId: gpId },
      {
        id: mintMappingId(parentKey),
        key: parentKey,
        lastSeenAt: NOW,
        nodeId: parentId,
      },
    ];
    const canonical: CanonicalNode[] = [
      {
        deletedAt: NOW,
        id: gpId,
        kind: "collection",
        parentId: null,
        title: "Archived Grandparent",
        url: null,
        urlNormalized: null,
      },
      {
        deletedAt: null,
        id: parentId,
        kind: "collection",
        parentId: gpId,
        title: "Live Child",
        url: null,
        urlNormalized: null,
      },
    ];

    const result = treeDiff({
      browser: BROWSER,
      canonical,
      mappings,
      now: NOW,
      parsed: [
        bookmarkNode("b1", "parent", "Nested", "https://nested.example"),
      ],
      profile: PROFILE,
    });

    const bm = result.changes.find((c) => c.table === "bookmark");
    expect(bm?.table).toBe("bookmark");
    if (bm?.table === "bookmark") {
      expect(bm.values.parentId).toBeNull();
    }
  });

  it("places bookmarks at root when a mapped collection is dangling, permanently deleted, or cyclic", () => {
    const danglingKey = makeMappingKey(BROWSER, PROFILE, "dangling");
    const purgedKey = makeMappingKey(BROWSER, PROFILE, "purged");
    const cycAKey = makeMappingKey(BROWSER, PROFILE, "cycA");
    const cycBKey = makeMappingKey(BROWSER, PROFILE, "cycB");
    const danglingId = mintNodeId(danglingKey);
    const purgedId = mintNodeId(purgedKey);
    const cycAId = mintNodeId(cycAKey);
    const cycBId = mintNodeId(cycBKey);

    const mappings: MappingRow[] = [
      {
        id: mintMappingId(danglingKey),
        key: danglingKey,
        lastSeenAt: NOW,
        nodeId: danglingId,
      },
      {
        id: mintMappingId(purgedKey),
        key: purgedKey,
        lastSeenAt: NOW,
        nodeId: purgedId,
      },
      {
        id: mintMappingId(cycAKey),
        key: cycAKey,
        lastSeenAt: NOW,
        nodeId: cycAId,
      },
      {
        id: mintMappingId(cycBKey),
        key: cycBKey,
        lastSeenAt: NOW,
        nodeId: cycBId,
      },
    ];
    const canonical: CanonicalNode[] = [
      // danglingId is intentionally absent from canonical
      {
        deletedAt: null,
        id: purgedId,
        isDeleted: 1,
        kind: "collection",
        parentId: null,
        title: "Purged",
        url: null,
        urlNormalized: null,
      },
      {
        deletedAt: null,
        id: cycAId,
        kind: "collection",
        parentId: cycBId,
        title: "Cycle A",
        url: null,
        urlNormalized: null,
      },
      {
        deletedAt: null,
        id: cycBId,
        kind: "collection",
        parentId: cycAId,
        title: "Cycle B",
        url: null,
        urlNormalized: null,
      },
    ];

    const result = treeDiff({
      browser: BROWSER,
      canonical,
      mappings,
      now: NOW,
      parsed: [
        bookmarkNode("b-dangling", "dangling", "D", "https://dangling.example"),
        bookmarkNode("b-purged", "purged", "P", "https://purged.example"),
        bookmarkNode("b-cycle", "cycA", "C", "https://cycle.example"),
      ],
      profile: PROFILE,
    });

    const bms = result.changes.filter((c) => c.table === "bookmark");
    expect(bms).toHaveLength(3);
    for (const bm of bms) {
      expect(bm.values.parentId).toBeNull();
    }
  });
});
