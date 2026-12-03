// A backup merge applied through the real write adapter, read back with the
// named queries the app uses. Proves Evolu accepts the planned writes and the
// rows land in the right place.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyWrites } from "./apply.ts";
import { buildBackup, parseBackup, planBackupMerge } from "./backup.ts";
import type { BackupFile, LibrarySnapshot } from "./backup.ts";
import { mintBookmarkTagId, newNodeId, newTagId } from "./ids.ts";
import { bookmarks, collections, tags } from "./queries.ts";
import { createTestClient, waitForRows } from "./test/node-client.ts";
import type { TestClient } from "./test/node-client.ts";
import {
  bookmarkTagUpsert,
  bookmarkUpsert,
  collectionUpsert,
  tagUpsert,
} from "./writes.ts";

const snapshotOf = async (client: TestClient): Promise<LibrarySnapshot> => {
  const [bookmarkRows, collectionRows, tagRows, tagJoins] = await Promise.all([
    client.evolu.loadQuery(bookmarks.allIncludingTrashed()),
    client.evolu.loadQuery(collections.allIncludingTrashed()),
    client.evolu.loadQuery(tags.allNames()),
    client.evolu.loadQuery(tags.allBookmarkTags()),
  ]);
  return {
    bookmarks: bookmarkRows,
    collections: collectionRows,
    tagJoins,
    tags: tagRows,
  };
};

const settle = (client: TestClient, bookmarkCount: number): Promise<void> =>
  waitForRows(async () => {
    const rows = await client.evolu.loadQuery(bookmarks.allIncludingTrashed());
    return rows.length === bookmarkCount;
  });

describe("backup merge through Evolu", () => {
  let source: TestClient;
  let target: TestClient;
  let folderId: ReturnType<typeof newNodeId>;
  let backup: BackupFile;

  beforeAll(async () => {
    source = await createTestClient("backup-source");
    target = await createTestClient("backup-target");
  });

  afterAll(async () => {
    await source.dispose();
    await target.dispose();
  });

  it("exports a library to a file that parses", async () => {
    const fileId = newNodeId();
    const tagId = newTagId();
    folderId = newNodeId();
    applyWrites(source.evolu, [
      collectionUpsert(folderId, { deletedAt: null, name: "Reading" }),
      tagUpsert(tagId, { name: "to-read" }),
      bookmarkUpsert(fileId, {
        cardSize: "tall",
        deletedAt: null,
        parentId: folderId,
        title: "An article",
        url: "https://example.com/article",
      }),
      bookmarkTagUpsert(mintBookmarkTagId(fileId, tagId), {
        bookmarkId: fileId,
        removedAt: null,
        tagId,
      }),
    ]);
    await settle(source, 1);
    const parsed = parseBackup(
      JSON.stringify(buildBackup(await snapshotOf(source)))
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    backup = parsed.value;
    expect(backup.bookmarks[0]).toMatchObject({
      parentId: folderId,
      tags: ["to-read"],
    });
  });

  it("recreates the file's bookmarks, collections and tags", async () => {
    const plan = planBackupMerge(backup, await snapshotOf(target));
    applyWrites(target.evolu, plan.changes);
    await settle(target, 1);
    const after = await snapshotOf(target);
    expect(after.bookmarks[0]).toMatchObject({
      cardSize: "tall",
      deletedAt: null,
      parentId: folderId,
      title: "An article",
      url: "https://example.com/article",
    });
    expect(after.collections.map((row) => row.name)).toEqual(["Reading"]);
    expect(after.tags.map((row) => row.name)).toEqual(["to-read"]);
    expect(after.tagJoins).toMatchObject([{ removedAt: null }]);
  });

  it("adds nothing when the same file is imported again", async () => {
    const plan = planBackupMerge(backup, await snapshotOf(target));
    expect(plan.changes).toEqual([]);
    // One bookmark and one collection; tags are names on bookmarks, not rows.
    expect(plan.skippedCount).toBe(2);
    applyWrites(target.evolu, plan.changes);
    const rows = await target.evolu.loadQuery(bookmarks.allIncludingTrashed());
    expect(rows).toHaveLength(1);
  });
});
