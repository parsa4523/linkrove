// Query behavior: search escaping, counts, favorites ordering, tag
// aggregation, and mapping filters — the reads P3/P4 build on.

import { DateIso } from "@evolu/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyWrites } from "./apply.ts";
import {
  mintBookmarkTagId,
  mintMappingId,
  newTagId,
  newNodeId,
} from "./ids.ts";
import { bookmarks, collections, duplicates, mappings } from "./queries.ts";
import { createTestClient, waitForRows } from "./test/node-client.ts";
import type { TestClient } from "./test/node-client.ts";
import {
  bookmarkPatch,
  bookmarkTagUpsert,
  bookmarkUpsert,
  collectionPatch,
  collectionUpsert,
  mappingPatch,
  mappingUpsert,
  nowIso,
  tagPatch,
  tagUpsert,
} from "./writes.ts";

describe("queries", () => {
  let client: TestClient;

  beforeAll(async () => {
    client = await createTestClient("queries");
  });

  afterAll(async () => {
    await client.dispose();
  });

  it("search escapes LIKE metacharacters in the term", async () => {
    const percent = newNodeId();
    const underscore = newNodeId();
    const plain = newNodeId();
    applyWrites(client.evolu, [
      bookmarkUpsert(percent, { title: "100% pure", url: "https://p.test" }),
      bookmarkUpsert(underscore, {
        title: "under_score",
        url: "https://u.test",
      }),
      bookmarkUpsert(plain, { title: "plain Titan", url: "https://t.test" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.search("Titan"));
      return rows.length >= 1;
    });

    const search = async (term: string): Promise<number> => {
      const rows = await client.evolu.loadQuery(bookmarks.search(term));
      return rows.length;
    };
    expect(await search("100%")).toBe(1);
    expect(await search("under_score")).toBe(1);
    expect(await search("score")).toBe(1);
    expect(await search("TITAN")).toBe(1);
    expect(await search("zzzz-none")).toBe(0);
  });

  it("libraryCounts reports live, favorited, and trashed deltas", async () => {
    const [before] = await client.evolu.loadQuery(bookmarks.libraryCounts());
    if (before === undefined) {
      throw new Error("counts row missing");
    }
    const live = newNodeId();
    const fav = newNodeId();
    const dead = newNodeId();
    applyWrites(client.evolu, [
      bookmarkUpsert(live, { title: "L", url: "https://l.test" }),
      bookmarkUpsert(fav, {
        favoritedAt: DateIso.orThrow("2026-02-01T00:00:00.000Z"),
        title: "F",
        url: "https://f.test",
      }),
      bookmarkUpsert(dead, { title: "D", url: "https://d.test" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(dead));
      return rows.length === 1;
    });
    applyWrites(client.evolu, [bookmarkPatch(dead, { deletedAt: nowIso() })]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(dead));
      return rows[0]?.deletedAt !== null;
    });
    const counts = await client.evolu.loadQuery(bookmarks.libraryCounts());
    const [row] = counts;
    expect(row).toBeDefined();
    expect(row?.live).toBe(before.live + 2);
    expect(row?.favorited).toBe(before.favorited + 1);
    expect(row?.trashed).toBe(before.trashed + 1);
  });

  it("favorites order by favoritedAt desc and carry tag names", async () => {
    const older = newNodeId();
    const newer = newNodeId();
    const tagId = newTagId();
    applyWrites(client.evolu, [
      bookmarkUpsert(older, {
        favoritedAt: DateIso.orThrow("2026-01-01T00:00:00.000Z"),
        title: "Older fav",
        url: "https://of.test",
      }),
      bookmarkUpsert(newer, {
        favoritedAt: DateIso.orThrow("2026-03-01T00:00:00.000Z"),
        title: "Newer fav",
        url: "https://nf.test",
      }),
      tagUpsert(tagId, { name: "zeta" }),
      bookmarkTagUpsert(mintBookmarkTagId(newer, tagId), {
        bookmarkId: newer,
        tagId,
      }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.favorites());
      return rows.some((row) => row.title === "Older fav");
    });
    const rows = await client.evolu.loadQuery(bookmarks.favorites());
    const titles = rows.map((row) => String(row.title));
    // favoritedAt desc across the whole file's library (other tests add
    // favorites too), so assert relative order, not exact membership.
    const newerAt = titles.indexOf("Newer fav");
    const olderAt = titles.indexOf("Older fav");
    expect(newerAt).toBeGreaterThanOrEqual(0);
    expect(olderAt).toBeGreaterThan(newerAt);
    const newerRow = rows[newerAt];
    expect(newerRow?.tagNames).toBe("zeta");
  });

  it("mappings.forNode skips removed mappings; duplicates find url twins", async () => {
    const node = newNodeId();
    const other = newNodeId();
    const url = "https://twin.test/page";
    const mappingId = mintMappingId("safari:Main:twin");
    applyWrites(client.evolu, [
      mappingUpsert(mappingId, {
        key: "safari:Main:twin",
        lastSeenAt: nowIso(),
        nodeId: node,
      }),
      bookmarkUpsert(node, { title: "Twin", url }),
      bookmarkUpsert(other, { title: "Twin two", url: `${url}?x=1` }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(mappings.forNode(node));
      return rows.length === 1;
    });
    applyWrites(client.evolu, [
      mappingPatch(mappingId, { removedAt: nowIso() }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(mappings.forNode(node));
      return rows.length === 0;
    });
    const dupes = await client.evolu.loadQuery(duplicates.candidates());
    expect(dupes.length).toBeGreaterThanOrEqual(2);
  });

  it("collections.descendantIds terminates on cyclic parentId graphs", async () => {
    const colA = newNodeId();
    const colB = newNodeId();
    applyWrites(client.evolu, [
      collectionUpsert(colA, { name: "Cycle A", parentId: null }),
      collectionUpsert(colB, { name: "Cycle B", parentId: colA }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(collections.byId(colB));
      return rows.length === 1;
    });
    // Introduce a cycle: A -> B -> A
    applyWrites(client.evolu, [collectionPatch(colA, { parentId: colB })]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(collections.byId(colA));
      return rows[0]?.parentId === colB;
    });

    const descendants = await client.evolu.loadQuery(
      collections.descendantIds(colA)
    );
    const ids = descendants.map((row) => row.id).toSorted();
    expect(ids).toEqual([colA, colB].toSorted());
  });

  it("inTag and inCollectionWithTag exclude bookmarks when the tag is deleted", async () => {
    const col = newNodeId();
    const bm = newNodeId();
    const tagId = newTagId();
    applyWrites(client.evolu, [
      collectionUpsert(col, { name: "Tagged Col" }),
      tagUpsert(tagId, { name: "ephemeral-tag" }),
      bookmarkUpsert(bm, {
        parentId: col,
        title: "Tagged BM",
        url: "https://tagged.test/item",
      }),
      bookmarkTagUpsert(mintBookmarkTagId(bm, tagId), {
        bookmarkId: bm,
        tagId,
      }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.inTag(tagId));
      return rows.length === 1;
    });

    const beforeCol = await client.evolu.loadQuery(
      bookmarks.inCollectionWithTag({
        includeTrashed: false,
        parentId: col,
        tagId,
      })
    );
    expect(beforeCol).toHaveLength(1);

    applyWrites(client.evolu, [tagPatch(tagId, { deletedAt: nowIso() })]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.inTag(tagId));
      return rows.length === 0;
    });

    const afterCol = await client.evolu.loadQuery(
      bookmarks.inCollectionWithTag({
        includeTrashed: false,
        parentId: col,
        tagId,
      })
    );
    expect(afterCol).toHaveLength(0);
  });

  it("zero-argument query factories return cached immutable query instances", () => {
    expect(bookmarks.favorites()).toBe(bookmarks.favorites());
    expect(bookmarks.libraryCounts()).toBe(bookmarks.libraryCounts());
    expect(collections.tree()).toBe(collections.tree());
    expect(duplicates.candidates()).toBe(duplicates.candidates());
    expect(mappings.all()).toBe(mappings.all());
  });
});
