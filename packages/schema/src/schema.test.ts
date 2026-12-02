// Round-trip and invariant tests for the Evolu schema, ids, and bridge row
// shapes. Each file boots its own node-side client on a temp data dir.

import { DateIso } from "@evolu/common";
import { isLocalOnlyTable } from "@evolu/common/local-first";
import { beforeAll, afterAll, describe, expect, it } from "vitest";

import { applyWrites } from "./apply.ts";
import type { BookmarkRow } from "./bridge.ts";
import { mintNodeId, mintMappingId, mintSourceId, newNodeId } from "./ids.ts";
import { bookmarks, collections, mappings } from "./queries.ts";
import { createTestClient, waitForRows } from "./test/node-client.ts";
import type { TestClient } from "./test/node-client.ts";
import { bookmarkUpsert, collectionUpsert, mappingUpsert } from "./writes.ts";

describe("schema", () => {
  let client: TestClient;

  beforeAll(async () => {
    client = await createTestClient("schema");
  });

  afterAll(async () => {
    await client.dispose();
  });

  it("local-only tables can never sync", () => {
    expect(isLocalOnlyTable("_browserSource")).toBe(true);
    expect(isLocalOnlyTable("_uiPref")).toBe(true);
    expect(isLocalOnlyTable("bookmark")).toBe(false);
    expect(isLocalOnlyTable("mapping")).toBe(false);
  });

  it("minted ids are deterministic and namespaced", () => {
    const key = "chrome:Default:abc123";
    expect(mintNodeId(key)).toBe(mintNodeId(key));
    expect(mintNodeId(key)).not.toBe(mintNodeId(`${key}x`));
    expect(mintNodeId(key)).not.toBe(mintMappingId(key));
    expect(mintSourceId("chrome:Default")).toBe(mintSourceId("chrome:Default"));
  });

  it("rows round-trip with nullable and provenance columns", async () => {
    const collectionId = mintNodeId("chrome:Default:folder1");
    const bookmarkId = mintNodeId("chrome:Default:bm1");
    const tagTime = DateIso.orThrow("2026-01-01T00:00:00.000Z");
    applyWrites(client.evolu, [
      collectionUpsert(collectionId, {
        externalId: "folder1",
        lastSeenAt: tagTime,
        name: "Reading",
      }),
      bookmarkUpsert(bookmarkId, {
        aspect: "landscape",
        cardSize: "compact",
        description: "A page",
        externalId: "bm1",
        favoritedAt: tagTime,
        lastSeenAt: tagTime,
        parentId: collectionId,
        sourceBrowser: "chrome",
        sourceProfile: "Default",
        title: "Example",
        url: "https://example.com/a?utm_source=x&utm_medium=y",
      }),
      mappingUpsert(mintMappingId("chrome:Default:bm1"), {
        key: "chrome:Default:bm1",
        lastSeenAt: tagTime,
        nodeId: bookmarkId,
      }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(bookmarkId));
      return rows.length === 1;
    });

    const bookmarkRows = await client.evolu.loadQuery(
      bookmarks.byId(bookmarkId)
    );
    const [row] = bookmarkRows;
    expect(row).toBeDefined();
    if (row === undefined) {
      throw new Error("row missing");
    }
    const { title, url } = row;
    if (title === null || url === null) {
      throw new Error("bookmark title/url invariants broken");
    }
    const bridgeRow: BookmarkRow = { ...row, title, url };
    expect(bridgeRow.title).toBe("Example");
    expect(bridgeRow.url).toBe(
      "https://example.com/a?utm_source=x&utm_medium=y"
    );
    expect(bridgeRow.urlNormalized).toBe("https://example.com/a");
    expect(bridgeRow.description).toBe("A page");
    expect(bridgeRow.aspect).toBe("landscape");
    expect(bridgeRow.cardSize).toBe("compact");
    expect(bridgeRow.favoritedAt).toBe(tagTime);
    expect(bridgeRow.deletedAt).toBeNull();
    expect(bridgeRow.parentId).toBe(collectionId);
    expect(bridgeRow.lastSeenAt).toBe(tagTime);

    const collectionRows = await client.evolu.loadQuery(
      collections.byId(collectionId)
    );
    expect(collectionRows[0]?.name).toBe("Reading");

    const mappingRows = await client.evolu.loadQuery(mappings.all());
    expect(mappingRows[0]?.key).toBe("chrome:Default:bm1");
    expect(mappingRows[0]?.nodeId).toBe(bookmarkId);
  });

  it("a row with no optional fields stores nulls and keeps createdAt", async () => {
    const minimalId = newNodeId();
    applyWrites(client.evolu, [
      bookmarkUpsert(minimalId, { title: "M", url: "https://minimal.test" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(minimalId));
      return rows.length === 1;
    });
    const rows = await client.evolu.loadQuery(bookmarks.byId(minimalId));
    const [row] = rows;
    expect(row).toBeDefined();
    if (row === undefined) {
      throw new Error("row missing");
    }
    expect(row.description).toBeNull();
    expect(row.aspect).toBeNull();
    expect(row.cardSize).toBeNull();
    expect(row.deletedAt).toBeNull();
    expect(typeof row.createdAt).toBe("string");
    expect(row.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
  });

  it("createdAt ordering follows insertion order for distinct times (asc)", async () => {
    const first = newNodeId();
    const second = newNodeId();
    applyWrites(client.evolu, [
      bookmarkUpsert(first, { title: "One", url: "https://one.test" }),
    ]);
    // createdAt has millisecond granularity, so two rapid writes can tie;
    // the contract only orders distinct-millisecond inserts deterministically.
    // oxlint-disable-next-line promise/avoid-new -- sleep between writes
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    applyWrites(client.evolu, [
      bookmarkUpsert(second, { title: "Two", url: "https://two.test" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(second));
      return rows.length === 1;
    });
    const rows = await client.evolu.loadQuery(bookmarks.allIncludingTrashed());
    const ids = rows.map((row) => row.id);
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
  });
});
