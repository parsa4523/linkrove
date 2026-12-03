// Behavior of the pure backup functions: parsing, building, and merge
// planning. The database round-trip lives in backup-roundtrip.test.ts.
import { describe, expect, it } from "vitest";

import {
  BACKUP_FORMAT,
  BACKUP_MAX_BYTES,
  BACKUP_VERSION,
  buildBackup,
  parseBackup,
  planBackupMerge,
} from "./backup.ts";
import type { BackupBookmark, BackupFile, LibrarySnapshot } from "./backup.ts";

const bookmark = (overrides: Partial<BackupBookmark>): BackupBookmark => ({
  aspect: null,
  cardSize: null,
  deletedAt: null,
  description: null,
  favoritedAt: null,
  id: "bm-1",
  parentId: null,
  tags: [],
  title: "Example",
  url: "https://example.com/a",
  ...overrides,
});

const file = (overrides: Partial<BackupFile> = {}): BackupFile => ({
  app: BACKUP_FORMAT,
  bookmarks: [],
  collections: [],
  exportedAt: "2026-12-03T00:00:00.000Z",
  format: BACKUP_FORMAT,
  version: BACKUP_VERSION,
  ...overrides,
});

const EMPTY: LibrarySnapshot = {
  bookmarks: [],
  collections: [],
  tagJoins: [],
  tags: [],
};

/** One existing bookmark row that already holds example.com/a. */
const libraryRow = (overrides: Record<string, unknown> = {}) => ({
  aspect: null,
  cardSize: null,
  deletedAt: null,
  description: null,
  favoritedAt: null,
  id: "existing",
  parentId: null,
  title: "Existing",
  url: null,
  urlNormalized: "https://example.com/a",
  ...overrides,
});

describe("parseBackup", () => {
  it("accepts a file buildBackup produced", () => {
    const built = buildBackup(EMPTY);
    const parsed = parseBackup(JSON.stringify(built));
    expect(parsed.ok).toBe(true);
  });

  it("rejects text that is not JSON", () => {
    expect(parseBackup("{not json")).toEqual({ error: "invalid", ok: false });
  });

  it("rejects a file with a foreign format marker", () => {
    const foreign = JSON.stringify({ ...file(), format: "other-app" });
    expect(parseBackup(foreign)).toEqual({
      error: "not-a-backup",
      ok: false,
    });
  });

  it("rejects a file from an unknown version", () => {
    const future = JSON.stringify({ ...file(), version: 2 });
    expect(parseBackup(future)).toEqual({ error: "not-a-backup", ok: false });
  });

  it("rejects text over the size limit without parsing it", () => {
    expect(parseBackup("x".repeat(BACKUP_MAX_BYTES + 1))).toEqual({
      error: "too-large",
      ok: false,
    });
  });

  it("drops malformed rows and keeps the valid ones", () => {
    const json: Record<string, unknown> = {
      ...file(),
      bookmarks: [
        bookmark({ id: "good" }),
        bookmark({ title: "" }),
        bookmark({ url: "" }),
        { id: "no-url" },
      ],
      collections: [{ id: "c1", name: "Read later", parentId: null }, {}],
    };
    const parsed = parseBackup(JSON.stringify(json));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.bookmarks.map((row) => row.id)).toEqual(["good"]);
    expect(parsed.value.collections).toHaveLength(1);
  });

  it("keeps only valid tag names and card settings on a row", () => {
    const json: Record<string, unknown> = {
      ...file(),
      bookmarks: [
        {
          ...bookmark({ id: "bm" }),
          cardSize: "enormous",
          tags: ["ok", "", 7, "also-ok"],
        },
      ],
    };
    const parsed = parseBackup(JSON.stringify(json));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.bookmarks[0]).toMatchObject({
      cardSize: null,
      tags: ["ok", "also-ok"],
    });
  });
});

describe("buildBackup", () => {
  const rows = {
    bookmarks: [
      {
        aspect: "landscape",
        cardSize: "tall",
        deletedAt: null,
        description: "A page",
        favoritedAt: "2026-11-01T00:00:00.000Z",
        id: "bm-1",
        parentId: "c1",
        title: "Favorited",
        url: "https://example.com/a",
        urlNormalized: "https://example.com/a",
      },
      {
        aspect: null,
        cardSize: null,
        deletedAt: "2026-11-02T00:00:00.000Z",
        description: null,
        favoritedAt: null,
        id: "bm-2",
        parentId: null,
        title: "Trashed",
        url: "https://example.com/b",
        urlNormalized: "https://example.com/b",
      },
      {
        aspect: null,
        cardSize: null,
        deletedAt: null,
        description: null,
        favoritedAt: null,
        id: "bm-3",
        parentId: null,
        title: "No url yet (mid-sync)",
        url: null,
        urlNormalized: null,
      },
    ],
    collections: [
      { id: "c1", name: "Reading", parentId: null },
      { id: "c2", name: null, parentId: null },
    ],
    tagJoins: [
      { bookmarkId: "bm-1", removedAt: null, tagId: "t1" },
      { bookmarkId: "bm-1", removedAt: null, tagId: "t2" },
      { bookmarkId: "bm-1", removedAt: null, tagId: "t3" },
      {
        bookmarkId: "bm-1",
        removedAt: "2026-11-01T00:00:00.000Z",
        tagId: "t4",
      },
      { bookmarkId: "bm-2", removedAt: null, tagId: "t1" },
    ],
    tags: [
      { deletedAt: null, id: "t1", name: "zebra" },
      { deletedAt: null, id: "t2", name: "alpha" },
      { deletedAt: "2026-11-01T00:00:00.000Z", id: "t3", name: "deleted" },
      { deletedAt: null, id: "t4", name: "removed-join" },
    ],
  } as const;

  it("exports bookmarks with their card settings, dates and tag names", () => {
    const built = buildBackup(rows);
    expect(built.bookmarks[0]).toEqual({
      aspect: "landscape",
      cardSize: "tall",
      deletedAt: null,
      description: "A page",
      favoritedAt: "2026-11-01T00:00:00.000Z",
      id: "bm-1",
      parentId: "c1",
      tags: ["alpha", "zebra"],
      title: "Favorited",
      url: "https://example.com/a",
    });
  });

  it("keeps trashed bookmarks, marked by deletedAt", () => {
    expect(buildBackup(rows).bookmarks[1]).toMatchObject({
      deletedAt: "2026-11-02T00:00:00.000Z",
      tags: ["zebra"],
    });
  });

  it("leaves out rows missing a required field and nameless collections", () => {
    const built = buildBackup(rows);
    expect(built.bookmarks.map((row) => row.id)).toEqual(["bm-1", "bm-2"]);
    expect(built.collections).toEqual([
      { id: "c1", name: "Reading", parentId: null },
    ]);
  });

  it("round-trips through parseBackup", () => {
    const built = buildBackup(rows, new Date("2026-12-03T10:00:00.000Z"));
    const parsed = parseBackup(JSON.stringify(built));
    expect(parsed).toEqual({ ok: true, value: built });
  });
});

// Shape helpers: the merge returns SchemaWrite unions, so tests read the
// fields they care about rather than whole branded objects.
const upsertsOf = (
  plan: ReturnType<typeof planBackupMerge>,
  table: string
): Record<string, unknown>[] =>
  plan.changes
    .filter((change) => change.table === table && change.kind === "upsert")
    .map((change) => ({ id: change.id, ...change.values }));

describe("planBackupMerge", () => {
  it("adds every row into an empty library", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [
          bookmark({ id: "bm-1", parentId: "c1", tags: ["reading"] }),
        ],
        collections: [{ id: "c1", name: "Reading", parentId: null }],
      }),
      EMPTY
    );
    expect(plan.skippedCount).toBe(0);
    expect(upsertsOf(plan, "collection")).toHaveLength(1);
    expect(upsertsOf(plan, "bookmark")).toHaveLength(1);
    expect(upsertsOf(plan, "tag")).toHaveLength(1);
    expect(upsertsOf(plan, "bookmarkTag")).toHaveLength(1);
  });

  it("skips a bookmark whose id is already in the library", () => {
    const library: LibrarySnapshot = {
      ...EMPTY,
      bookmarks: [
        {
          aspect: null,
          cardSize: null,
          deletedAt: null,
          description: null,
          favoritedAt: null,
          id: "bm-1",
          parentId: null,
          title: "Edited locally",
          url: "https://elsewhere.test/",
          urlNormalized: "https://elsewhere.test/",
        },
      ],
    };
    const plan = planBackupMerge(file({ bookmarks: [bookmark({})] }), library);
    expect(plan.changes).toEqual([]);
    expect(plan.skippedCount).toBe(1);
  });

  it("skips a bookmark whose URL exists, even under another id", () => {
    const plan = planBackupMerge(
      file({ bookmarks: [bookmark({ id: "new-id" })] }),
      { ...EMPTY, bookmarks: [libraryRow({})] }
    );
    expect(plan.changes).toEqual([]);
    expect(plan.skippedCount).toBe(1);
  });

  it("normalizes URLs before comparing, like ingest does", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [
          bookmark({
            id: "new-id",
            url: "HTTPS://example.com/a?utm_source=x",
          }),
        ],
      }),
      { ...EMPTY, bookmarks: [libraryRow({})] }
    );
    expect(plan.skippedCount).toBe(1);
  });

  it("falls back to the raw url when urlNormalized is missing", () => {
    const plan = planBackupMerge(
      file({ bookmarks: [bookmark({ id: "new-id" })] }),
      {
        ...EMPTY,
        bookmarks: [
          libraryRow({ url: "https://example.com/a", urlNormalized: null }),
        ],
      }
    );
    expect(plan.skippedCount).toBe(1);
  });

  it("treats a trashed bookmark as still present", () => {
    const plan = planBackupMerge(
      file({ bookmarks: [bookmark({ id: "new-id" })] }),
      {
        ...EMPTY,
        bookmarks: [libraryRow({ deletedAt: "2026-11-01T00:00:00.000Z" })],
      }
    );
    expect(plan.changes).toEqual([]);
    expect(plan.skippedCount).toBe(1);
  });

  it("imports a trashed bookmark into trash", () => {
    const deletedAt = "2026-11-01T00:00:00.000Z";
    const plan = planBackupMerge(
      file({ bookmarks: [bookmark({ deletedAt, id: "bm-1" })] }),
      EMPTY
    );
    expect(upsertsOf(plan, "bookmark")[0]).toMatchObject({ deletedAt });
  });

  it("keeps favorites and card settings", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [
          bookmark({
            aspect: "portrait",
            cardSize: "tall",
            favoritedAt: "2026-11-01T00:00:00.000Z",
          }),
        ],
      }),
      EMPTY
    );
    expect(upsertsOf(plan, "bookmark")[0]).toMatchObject({
      aspect: "portrait",
      cardSize: "tall",
      favoritedAt: "2026-11-01T00:00:00.000Z",
    });
  });

  it("reuses a live tag by name and creates only the missing ones", () => {
    const plan = planBackupMerge(
      file({ bookmarks: [bookmark({ tags: ["Reading", "new-tag"] })] }),
      {
        ...EMPTY,
        tags: [{ deletedAt: null, id: "t-existing", name: "reading" }],
      }
    );
    const created = upsertsOf(plan, "tag");
    expect(created.map((tag) => tag.name)).toEqual(["new-tag"]);
    const joins = upsertsOf(plan, "bookmarkTag").map((join) => join.tagId);
    expect(joins).toEqual(["t-existing", created[0]?.id]);
  });

  it("creates a tag once for bookmarks that share it", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [
          bookmark({ id: "bm-1", tags: ["shared"] }),
          bookmark({
            id: "bm-2",
            tags: ["Shared"],
            url: "https://example.com/b",
          }),
        ],
      }),
      EMPTY
    );
    expect(upsertsOf(plan, "tag")).toHaveLength(1);
    expect(upsertsOf(plan, "bookmarkTag")).toHaveLength(2);
  });

  it("does not reuse the name of a trashed tag", () => {
    const plan = planBackupMerge(
      file({ bookmarks: [bookmark({ tags: ["old"] })] }),
      {
        ...EMPTY,
        tags: [
          { deletedAt: "2026-11-01T00:00:00.000Z", id: "t-old", name: "old" },
        ],
      }
    );
    expect(upsertsOf(plan, "tag")).toHaveLength(1);
  });

  it("skips a collection that already exists and leaves its bookmarks in it", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [bookmark({ parentId: "c1" })],
        collections: [{ id: "c1", name: "Renamed locally", parentId: null }],
      }),
      { ...EMPTY, collections: [{ id: "c1", name: "Reading", parentId: null }] }
    );
    expect(upsertsOf(plan, "collection")).toEqual([]);
    expect(plan.skippedCount).toBe(1);
    expect(upsertsOf(plan, "bookmark")[0]).toMatchObject({ parentId: "c1" });
  });

  it("creates nested collections and keeps the parent link", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [bookmark({ parentId: "c-child" })],
        collections: [
          { id: "c-child", name: "Child", parentId: "c-root" },
          { id: "c-root", name: "Root", parentId: null },
        ],
      }),
      EMPTY
    );
    const byId = new Map(
      upsertsOf(plan, "collection").map((row) => [row.id, row])
    );
    expect(byId.get("c-root")).toMatchObject({ parentId: null });
    expect(byId.get("c-child")).toMatchObject({ parentId: "c-root" });
  });

  it("moves a collection or bookmark to the root when its parent is missing", () => {
    const plan = planBackupMerge(
      file({
        bookmarks: [bookmark({ parentId: "c-gone" })],
        collections: [{ id: "c-orphan", name: "Orphan", parentId: "c-gone" }],
      }),
      EMPTY
    );
    expect(upsertsOf(plan, "collection")[0]).toMatchObject({ parentId: null });
    expect(upsertsOf(plan, "bookmark")[0]).toMatchObject({ parentId: null });
  });
});

describe("a library importing its own backup", () => {
  // The rows buildBackup reads, shared so export and import see one library.
  const rows: LibrarySnapshot = {
    bookmarks: [
      {
        aspect: "landscape",
        cardSize: "tall",
        deletedAt: null,
        description: "A page",
        favoritedAt: "2026-11-01T00:00:00.000Z",
        id: "bm-1",
        parentId: "c1",
        title: "Favorited",
        url: "https://example.com/a",
        urlNormalized: "https://example.com/a",
      },
      {
        aspect: null,
        cardSize: null,
        deletedAt: "2026-11-02T00:00:00.000Z",
        description: null,
        favoritedAt: null,
        id: "bm-2",
        parentId: null,
        title: "Trashed",
        url: "https://example.com/b",
        urlNormalized: "https://example.com/b",
      },
    ],
    collections: [{ id: "c1", name: "Reading", parentId: null }],
    tagJoins: [{ bookmarkId: "bm-1", removedAt: null, tagId: "t1" }],
    tags: [{ deletedAt: null, id: "t1", name: "zebra" }],
  };

  it("plans nothing", () => {
    const parsed = parseBackup(JSON.stringify(buildBackup(rows)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const plan = planBackupMerge(parsed.value, rows);
    expect(plan.changes).toEqual([]);
    expect(plan.skippedCount).toBe(3);
    expect(plan.droppedCount).toBe(0);
  });

  it("plans the full content into an empty library", () => {
    const parsed = parseBackup(JSON.stringify(buildBackup(rows)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const plan = planBackupMerge(parsed.value, EMPTY);
    expect(plan.skippedCount).toBe(0);
    expect(upsertsOf(plan, "collection")).toHaveLength(1);
    expect(upsertsOf(plan, "bookmark")).toHaveLength(2);
    expect(upsertsOf(plan, "tag")).toHaveLength(1);
    expect(upsertsOf(plan, "bookmarkTag")).toHaveLength(1);
  });
});
