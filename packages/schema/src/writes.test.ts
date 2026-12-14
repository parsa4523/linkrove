// Behavior of the write builders through applyWrites: idempotent mapping
// upserts, trash/restore (including the collection subtree), tag
// attach/remove/re-attach resurrection, and the local-only rows.

import { sqliteTrue } from "@evolu/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyWrites } from "./apply.ts";
import {
  mintBookmarkTagId,
  mintMappingId,
  mintNodeId,
  mintSourceId,
  newTagId,
  newNodeId,
  UiPrefRowId,
} from "./ids.ts";
import {
  bookmarks,
  collections,
  mappings,
  prefs,
  sources,
  tags,
  trash,
} from "./queries.ts";
import { createTestClient, waitForRows } from "./test/node-client.ts";
import type { TestClient } from "./test/node-client.ts";
import {
  bookmarkPatch,
  bookmarkTagUpsert,
  bookmarkUpsert,
  collectionPatch,
  collectionUpsert,
  browserSourceUpsert,
  mappingUpsert,
  nowIso,
  tagUpsert,
  uiPrefUpsert,
} from "./writes.ts";

describe("writes", () => {
  let client: TestClient;

  beforeAll(async () => {
    client = await createTestClient("writes");
  });

  afterAll(async () => {
    await client.dispose();
  });

  it("mapping upsert is idempotent: same patch twice, one row, same state", async () => {
    const nodeId = newNodeId();
    const key = "chrome:Default:bm42";
    const mappingId = mintMappingId(key);
    applyWrites(client.evolu, [
      bookmarkUpsert(nodeId, { title: "BM42", url: "https://bm42.test" }),
      mappingUpsert(mappingId, {
        key,
        lastSeenAt: nowIso(),
        nodeId,
      }),
    ]);
    const t1 = nowIso();
    applyWrites(client.evolu, [
      mappingUpsert(mappingId, {
        key,
        lastPushedAt: t1,
        lastPushedHash: "hash-1",
        lastSeenAt: t1,
        nodeId,
      }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(mappings.all());
      return rows.length === 1 && rows[0]?.lastPushedHash === "hash-1";
    });
  });

  it("trash and restore flip deletedAt and the trash count", async () => {
    const id = newNodeId();
    applyWrites(client.evolu, [
      bookmarkUpsert(id, { title: "T", url: "https://trash.test" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(id));
      return rows.length === 1;
    });
    applyWrites(client.evolu, [bookmarkPatch(id, { deletedAt: nowIso() })]);
    await waitForRows(async () => {
      const counts = await client.evolu.loadQuery(trash.count());
      return counts[0]?.count === 1;
    });
    applyWrites(client.evolu, [bookmarkPatch(id, { deletedAt: null })]);
    await waitForRows(async () => {
      const counts = await client.evolu.loadQuery(trash.count());
      return counts[0]?.count === 0;
    });
  });

  it("collection subtree trash and restore cover every descendant", async () => {
    const a = mintNodeId("chrome:Default:colA");
    const b = mintNodeId("chrome:Default:colB");
    const c = mintNodeId("chrome:Default:colC");
    const bm = newNodeId();
    applyWrites(client.evolu, [
      collectionUpsert(a, { name: "A" }),
      collectionUpsert(b, { name: "B", parentId: a }),
      collectionUpsert(c, { name: "C", parentId: b }),
      bookmarkUpsert(bm, { parentId: c, title: "D", url: "https://deep.test" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(bm));
      return rows.length === 1;
    });

    const treeRows = await client.evolu.loadQuery(collections.descendantIds(a));
    const descendants = treeRows.map((row) => row.id);
    expect(descendants.toSorted()).toEqual([b, c].toSorted());

    applyWrites(client.evolu, [
      collectionPatch(a, { deletedAt: nowIso() }),
      collectionPatch(b, { deletedAt: nowIso() }),
      collectionPatch(c, { deletedAt: nowIso() }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(collections.byId(c));
      return rows[0]?.deletedAt !== null && rows[0]?.deletedAt !== undefined;
    });

    applyWrites(client.evolu, [
      collectionPatch(a, { deletedAt: null }),
      collectionPatch(b, { deletedAt: null }),
      collectionPatch(c, { deletedAt: null }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(collections.byId(c));
      return rows[0]?.deletedAt === null;
    });
  });

  it("tag re-attach resurrects the same join row", async () => {
    const bookmarkId = newNodeId();
    const tagId = newTagId();
    const pairId = mintBookmarkTagId(bookmarkId, tagId);
    applyWrites(client.evolu, [
      bookmarkUpsert(bookmarkId, { title: "TG", url: "https://tag.test" }),
      tagUpsert(tagId, { name: "reading" }),
      bookmarkTagUpsert(pairId, { bookmarkId, tagId }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(tags.forNode(bookmarkId));
      return rows.length === 1;
    });
    applyWrites(client.evolu, [
      bookmarkTagUpsert(pairId, {
        bookmarkId,
        removedAt: nowIso(),
        tagId,
      }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(tags.forNode(bookmarkId));
      return rows.every((row) => row.removedAt !== null);
    });
    applyWrites(client.evolu, [
      bookmarkTagUpsert(pairId, { bookmarkId, removedAt: null, tagId }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(tags.forNode(bookmarkId));
      return rows.length === 1 && rows[0]?.removedAt === null;
    });
  });

  it("local-only rows exist on device: source and prefs round-trip", async () => {
    const sourceId = mintSourceId("chrome:Default");
    applyWrites(client.evolu, [
      browserSourceUpsert(sourceId, {
        enabled: true,
        path: "/tmp/bookmarks",
        sourceKey: "chrome:Default",
        status: "idle",
      }),
      uiPrefUpsert(UiPrefRowId, {
        showTrashed: false,
        sortMode: "added",
        theme: "dark",
        viewMode: "grid",
      }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(sources.status());
      return rows.length === 1;
    });
    const sourceRows = await client.evolu.loadQuery(sources.status());
    expect(sourceRows[0]?.sourceKey).toBe("chrome:Default");
    expect(sourceRows[0]?.enabled).toBe(1);
    expect(sourceRows[0]?.path).toBe("/tmp/bookmarks");
    const prefRows = await client.evolu.loadQuery(prefs.current());
    expect(prefRows[0]?.sortMode).toBe("added");
    expect(prefRows[0]?.theme).toBe("dark");
    expect(prefRows[0]?.showTrashed).toBe(0);
  });

  it("permanent delete (isDeleted) hides bookmark from UI queries while keeping tombstone", async () => {
    const id = newNodeId();
    applyWrites(client.evolu, [
      bookmarkUpsert(id, { title: "Purge Me", url: "https://purge.test/item" }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(id));
      return rows.length === 1;
    });

    applyWrites(client.evolu, [
      bookmarkPatch(id, { deletedAt: nowIso(), isDeleted: sqliteTrue }),
    ]);
    await waitForRows(async () => {
      const rows = await client.evolu.loadQuery(bookmarks.byId(id));
      return rows.length === 0;
    });

    const searched = await client.evolu.loadQuery(bookmarks.search("Purge Me"));
    expect(searched.some((row) => row.id === id)).toBe(false);
    const all = await client.evolu.loadQuery(bookmarks.allIncludingTrashed());
    const tombstone = all.find((row) => row.id === id);
    expect(tombstone?.deletedAt).not.toBeNull();
    expect(tombstone?.isDeleted).toBe(1);
  });

  it("applyWrites throws with table/id/error details when a mutation returns ok: false", () => {
    const id = newNodeId();
    const fakeEvolu = {
      update: () => ({ error: { type: "ValidationError" }, ok: false }),
      upsert: () => ({ error: "bad payload", ok: false }),
    } as unknown as typeof client.evolu;

    expect(() =>
      applyWrites(fakeEvolu, [
        bookmarkUpsert(id, { title: "Fail", url: "https://fail.test" }),
      ])
    ).toThrow(new RegExp(`bookmark \\(${id}\\).*bad payload`, "u"));

    expect(() =>
      applyWrites(fakeEvolu, [bookmarkPatch(id, { title: "Fail patch" })])
    ).toThrow(new RegExp(`bookmark \\(${id}\\).*ValidationError`, "u"));
  });
});
