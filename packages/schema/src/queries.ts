// Named queries over the Evolu schema (Kysely builders via createQueryBuilder).
// Ordering replaces the retired fractional orderKey: bookmarks order by
// createdAt DESC ("added" sort), collections tree by createdAt ASC.
// Zero-argument queries compile once at module scope because Evolu Query values
// are immutable branded SQL strings.

import {
  createQueryBuilder,
  kyselySql as sql,
  sqliteTrue,
} from "@evolu/common";
import type { SqlBool } from "kysely";

import type { NodeId, SourceId, TagId } from "./ids.ts";
import { bookmarkSchema } from "./schema.ts";

export const createQuery = createQueryBuilder(bookmarkSchema);

const likeEscape = (term: string): string =>
  term.replaceAll(/[\\%_]/gu, (match) => `\\${match}`);

const UNIT_SEPARATOR = String.fromCodePoint(31);
const LIKE_ESCAPE_CHAR = "\\";
const SEARCH_LIMIT = 50;

const allBookmarksIncludingTrashedQuery = createQuery((db) =>
  db.selectFrom("bookmark").selectAll().orderBy("createdAt", "asc")
);

const favoriteBookmarksQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select((eb) => [
      "id",
      "parentId",
      "title",
      "url",
      "aspect",
      "cardSize",
      "createdAt",
      "deletedAt",
      "favoritedAt",
      "lastSeenAt",
      eb
        .selectFrom("bookmarkTag as bt")
        .innerJoin("tag as t", "t.id", "bt.tagId")
        .where("bt.bookmarkId", "=", eb.ref("bookmark.id"))
        .where("bt.removedAt", "is", null)
        .where("bt.isDeleted", "is not", sqliteTrue)
        .where("t.deletedAt", "is", null)
        .where("t.isDeleted", "is not", sqliteTrue)
        .select((eb2) =>
          eb2.fn
            .agg<string | null>("group_concat", [
              "t.name",
              sql`${UNIT_SEPARATOR}`,
            ])
            .as("tagNames")
        )
        .as("tagNames"),
    ])
    .where("deletedAt", "is", null)
    .where("isDeleted", "is not", sqliteTrue)
    .where("favoritedAt", "is not", null)
    .orderBy("favoritedAt", "desc")
);

const libraryCountsQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select([
      sql<number>`count(*) filter (where deletedAt is null)`.as("live"),
      sql<number>`count(*) filter (where favoritedAt is not null and deletedAt is null)`.as(
        "favorited"
      ),
      sql<number>`count(*) filter (where deletedAt is not null)`.as("trashed"),
    ])
    .where("isDeleted", "is not", sqliteTrue)
);

const allCollectionsIncludingTrashedQuery = createQuery((db) =>
  db.selectFrom("collection").selectAll().orderBy("createdAt", "asc")
);

const collectionTreeQuery = createQuery((db) =>
  db
    .selectFrom("collection")
    .selectAll()
    .where("deletedAt", "is", null)
    .where("isDeleted", "is not", sqliteTrue)
    .orderBy("createdAt", "asc")
);

const duplicateCandidatesQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select(["id", "title", "url", "urlNormalized"])
    .where("urlNormalized", "is not", null)
    .where("deletedAt", "is", null)
    .where("isDeleted", "is not", sqliteTrue)
);

const allMappingsQuery = createQuery((db) =>
  db.selectFrom("mapping").selectAll()
);

const currentPrefsQuery = createQuery((db) =>
  db.selectFrom("_uiPref").selectAll()
);

const sourceStatusQuery = createQuery((db) =>
  db
    .selectFrom("_browserSource")
    .selectAll()
    .where("isDeleted", "is not", sqliteTrue)
);

const allBookmarkTagsQuery = createQuery((db) =>
  db
    .selectFrom("bookmarkTag")
    .select(["id", "bookmarkId", "removedAt", "tagId"])
    .where("isDeleted", "is not", sqliteTrue)
);

const allTagNamesQuery = createQuery((db) => db.selectFrom("tag").selectAll());

const tagListQuery = createQuery((db) =>
  db
    .selectFrom("tag")
    .selectAll()
    .where("deletedAt", "is", null)
    .where("isDeleted", "is not", sqliteTrue)
    .orderBy("name", "asc")
);

const tagListWithCountsQuery = createQuery((db) =>
  db
    .selectFrom("tag as t")
    .leftJoin("bookmarkTag as bt", (join) =>
      join
        .onRef("bt.tagId", "=", "t.id")
        .on("bt.removedAt", "is", null)
        .on("bt.isDeleted", "is not", sqliteTrue)
    )
    .leftJoin("bookmark as b", (join) =>
      join
        .onRef("b.id", "=", "bt.bookmarkId")
        .on("b.deletedAt", "is", null)
        .on("b.isDeleted", "is not", sqliteTrue)
    )
    .select(["t.id as tagId", "t.name", sql<number>`count(b.id)`.as("count")])
    .where("t.deletedAt", "is", null)
    .where("t.isDeleted", "is not", sqliteTrue)
    .groupBy("t.id")
    .orderBy(sql`t.name collate nocase asc`)
);

const tagUsageQuery = createQuery((db) =>
  db
    .selectFrom("bookmarkTag")
    .selectAll()
    .where("removedAt", "is", null)
    .where("isDeleted", "is not", sqliteTrue)
);

const trashCountQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select([sql<number>`count(*)`.as("count")])
    .where("deletedAt", "is not", null)
    .where("isDeleted", "is not", sqliteTrue)
);

export const bookmarks = {
  /** Every bookmark row incl. trashed and tombstones; drives subtree reads,
   * ingest dedupe, and the trash sweep. Ordered createdAt asc for determinism. */
  allIncludingTrashed: () => allBookmarksIncludingTrashedQuery,

  /** Every version of one live/archived row (excludes permanently deleted);
   * drives the edit dialog. */
  byId: (nodeId: NodeId) =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .selectAll()
        .where("id", "=", nodeId)
        .where("isDeleted", "is not", sqliteTrue)
    ),

  /** Every favorited live bookmark, newest favorite first, with the sibling
   * tag aggregate used by the card grid. */
  favorites: () => favoriteBookmarksQuery,

  /** Children of one collection, newest first ('added' sort). */
  inCollection: (parentId: NodeId | null) =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .selectAll()
        .where("deletedAt", "is", null)
        .where("isDeleted", "is not", sqliteTrue)
        .$if(parentId === null, (qb) => qb.where("parentId", "is", null))
        .$if(parentId !== null, (qb) => qb.where("parentId", "=", parentId))
        .orderBy("createdAt", "desc")
    ),

  /** Ordered children incl. trashed, for trash browsing. */
  inCollectionIncludingTrashed: (parentId: NodeId | null) =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .selectAll()
        .where("isDeleted", "is not", sqliteTrue)
        .$if(parentId === null, (qb) => qb.where("parentId", "is", null))
        .$if(parentId !== null, (qb) => qb.where("parentId", "=", parentId))
        .orderBy("createdAt", "desc")
    ),

  /** Tag-filtered children of one collection, with the sibling tag names
   * aggregated via unit-separator group_concat (sorted client-side). */
  inCollectionWithTag: (args: {
    readonly includeTrashed: boolean;
    readonly parentId: NodeId | null;
    readonly tagId: TagId;
  }) =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .select((eb) => [
          "id",
          "parentId",
          "title",
          "url",
          "aspect",
          "cardSize",
          "deletedAt",
          eb
            .selectFrom("bookmarkTag as bt")
            .innerJoin("tag as t", "t.id", "bt.tagId")
            .where("bt.bookmarkId", "=", eb.ref("bookmark.id"))
            .where("bt.removedAt", "is", null)
            .where("bt.isDeleted", "is not", sqliteTrue)
            .where("t.deletedAt", "is", null)
            .where("t.isDeleted", "is not", sqliteTrue)
            .select((eb2) =>
              eb2.fn
                .agg<string | null>("group_concat", [
                  "t.name",
                  sql`${UNIT_SEPARATOR}`,
                ])
                .as("tagNames")
            )
            .as("tagNames"),
        ])
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom("bookmarkTag as ft")
              .innerJoin("tag as ftag", "ftag.id", "ft.tagId")
              .select("ft.id")
              .where("ft.bookmarkId", "=", eb.ref("bookmark.id"))
              .where("ft.tagId", "=", args.tagId)
              .where("ft.removedAt", "is", null)
              .where("ft.isDeleted", "is not", sqliteTrue)
              .where("ftag.deletedAt", "is", null)
              .where("ftag.isDeleted", "is not", sqliteTrue)
          )
        )
        .$if(!args.includeTrashed, (qb) => qb.where("deletedAt", "is", null))
        .where("isDeleted", "is not", sqliteTrue)
        .$if(args.parentId === null, (qb) => qb.where("parentId", "is", null))
        .$if(args.parentId !== null, (qb) =>
          qb.where("parentId", "=", args.parentId)
        )
        .orderBy("createdAt", "desc")
    ),

  /** All live bookmarks carrying one tag (flat, every collection), with the
   * sibling tag aggregate. Drives the sidebar tag filter. */
  inTag: (tagId: TagId) =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .select((eb) => [
          "id",
          "parentId",
          "title",
          "url",
          "aspect",
          "cardSize",
          "createdAt",
          "deletedAt",
          "lastSeenAt",
          eb
            .selectFrom("bookmarkTag as bt")
            .innerJoin("tag as t", "t.id", "bt.tagId")
            .where("bt.bookmarkId", "=", eb.ref("bookmark.id"))
            .where("bt.removedAt", "is", null)
            .where("bt.isDeleted", "is not", sqliteTrue)
            .where("t.deletedAt", "is", null)
            .where("t.isDeleted", "is not", sqliteTrue)
            .select((eb2) =>
              eb2.fn
                .agg<string | null>("group_concat", [
                  "t.name",
                  sql`${UNIT_SEPARATOR}`,
                ])
                .as("tagNames")
            )
            .as("tagNames"),
        ])
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom("bookmarkTag as ft")
              .innerJoin("tag as ftag", "ftag.id", "ft.tagId")
              .select("ft.id")
              .where("ft.bookmarkId", "=", eb.ref("bookmark.id"))
              .where("ft.tagId", "=", tagId)
              .where("ft.removedAt", "is", null)
              .where("ft.isDeleted", "is not", sqliteTrue)
              .where("ftag.deletedAt", "is", null)
              .where("ftag.isDeleted", "is not", sqliteTrue)
          )
        )
        .where("deletedAt", "is", null)
        .where("isDeleted", "is not", sqliteTrue)
        .orderBy("createdAt", "desc")
    ),

  /** One row of sidebar counts: live / favorited / trashed bookmarks. */
  libraryCounts: () => libraryCountsQuery,

  /** Case-insensitive substring search over title/url/urlNormalized for the
   * command palette. LIKE metacharacters in the term are escaped so a term
   * like "100%" matches the literal text only. */
  search: (term: string) =>
    createQuery((db) => {
      const pattern = `%${likeEscape(term.trim())}%`;
      const likeClause = (column: string) =>
        sql`${sql.ref(column)} like ${pattern} escape ${LIKE_ESCAPE_CHAR}`;
      return db
        .selectFrom("bookmark")
        .selectAll()
        .where(
          sql<SqlBool>`(${likeClause("title")} or ${likeClause("url")} or ${likeClause("urlNormalized")})`
        )
        .where("deletedAt", "is", null)
        .where("isDeleted", "is not", sqliteTrue)
        .orderBy("createdAt", "desc")
        .limit(SEARCH_LIMIT);
    }),
};

export const collections = {
  /** Every collection row incl. trashed and tombstones; drives the diff's
   * canonical set (same shape as bookmarks.allIncludingTrashed). */
  allIncludingTrashed: () => allCollectionsIncludingTrashedQuery,

  /** Every non-tombstoned version of one collection row. */
  byId: (nodeId: NodeId) =>
    createQuery((db) =>
      db
        .selectFrom("collection")
        .selectAll()
        .where("id", "=", nodeId)
        .where("isDeleted", "is not", sqliteTrue)
    ),

  /** Strict descendant ids of one collection, over live and trashed rows
   * (excluding permanently deleted tombstones) — drives subtree trash/restore.
   * Uses UNION (not UNION ALL) so SQLite deduplicates and terminates even on
   * cyclic parentId graphs. */
  descendantIds: (collectionId: NodeId) =>
    createQuery((db) =>
      db
        .withRecursive("tree", (cte) =>
          cte
            .selectFrom("collection")
            .select("id")
            .where("parentId", "=", collectionId)
            .where("isDeleted", "is not", sqliteTrue)
            .union(
              cte
                .selectFrom("tree")
                .innerJoin("collection", "collection.parentId", "tree.id")
                .select("collection.id")
                .where("collection.isDeleted", "is not", sqliteTrue)
            )
        )
        .selectFrom("tree")
        .select("id")
    ),

  /** All live collections, oldest first; the sidebar tree builds from this. */
  tree: () => collectionTreeQuery,
};

export const duplicates = {
  /** Bookmark rows sharing a normalized URL (excluding trashed). Grouped
   * client-side. */
  candidates: () => duplicateCandidatesQuery,
};

export const mappings = {
  all: () => allMappingsQuery,

  forNode: (nodeId: NodeId) =>
    createQuery((db) =>
      db
        .selectFrom("mapping")
        .selectAll()
        .where("nodeId", "=", nodeId)
        .where("removedAt", "is", null)
        .where("isDeleted", "is not", sqliteTrue)
    ),
};

export const prefs = {
  /** The single _uiPref row, if written yet. */
  current: () => currentPrefsQuery,
};

export const sources = {
  byId: (sourceId: SourceId) =>
    createQuery((db) =>
      db
        .selectFrom("_browserSource")
        .selectAll()
        .where("id", "=", sourceId)
        .where("isDeleted", "is not", sqliteTrue)
    ),

  status: () => sourceStatusQuery,
};

export const tags = {
  /** Every live/soft-removed bookmarkTag join row (for synchronous sheet lookup). */
  allBookmarkTags: () => allBookmarkTagsQuery,

  /** Every tag name incl. trashed, so trashed tags still reserve their name
   * for create/rename validation. */
  allNames: () => allTagNamesQuery,

  /** Join rows for one node incl. soft-removed (drives the picker's toggle
   * and the id-reuse map that makes re-tag resurrect, not duplicate). */
  forNode: (nodeId: NodeId) =>
    createQuery((db) =>
      db
        .selectFrom("bookmarkTag as bt")
        .innerJoin("tag as t", "t.id", "bt.tagId")
        .where("bt.bookmarkId", "=", nodeId)
        .where("bt.isDeleted", "is not", sqliteTrue)
        .where("t.deletedAt", "is", null)
        .where("t.isDeleted", "is not", sqliteTrue)
        .select(["bt.id", "bt.removedAt", "bt.tagId", "t.name"])
    ),

  list: () => tagListQuery,

  /** Sidebar rows: live bookmark usage per tag; zero-count tags stay visible. */
  listWithCounts: () => tagListWithCountsQuery,

  usage: () => tagUsageQuery,
};

export const trash = {
  /** Trashed bookmark count (collections trash separately via the tree). */
  count: () => trashCountQuery,
};
