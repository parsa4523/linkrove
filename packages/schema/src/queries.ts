// Named queries over the Evolu schema (Kysely builders via createQueryBuilder).
// Ordering replaces the retired fractional orderKey: bookmarks order by
// createdAt DESC ("added" sort), collections tree by createdAt ASC.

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

export const bookmarks = {
  /** Every bookmark row incl. trashed; drives subtree reads and the trash
   * sweep. Ordered createdAt asc for determinism. */
  allIncludingTrashed: () =>
    createQuery((db) =>
      db.selectFrom("bookmark").selectAll().orderBy("createdAt", "asc")
    ),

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
  favorites: () =>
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
          "favoritedAt",
          "lastSeenAt",
          eb
            .selectFrom("bookmarkTag as bt")
            .innerJoin("tag as t", "t.id", "bt.tagId")
            .where("bt.bookmarkId", "=", eb.ref("bookmark.id"))
            .where("bt.removedAt", "is", null)
            .where("t.deletedAt", "is", null)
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
    ),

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
            .where("t.deletedAt", "is", null)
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
              .select("ft.id")
              .where("ft.bookmarkId", "=", eb.ref("bookmark.id"))
              .where("ft.tagId", "=", args.tagId)
              .where("ft.removedAt", "is", null)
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
            .where("t.deletedAt", "is", null)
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
              .select("ft.id")
              .where("ft.bookmarkId", "=", eb.ref("bookmark.id"))
              .where("ft.tagId", "=", tagId)
              .where("ft.removedAt", "is", null)
          )
        )
        .where("deletedAt", "is", null)
        .where("isDeleted", "is not", sqliteTrue)
        .orderBy("createdAt", "desc")
    ),

  /** One row of sidebar counts: live / favorited / trashed bookmarks. */
  libraryCounts: () =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .select([
          sql<number>`count(*) filter (where deletedAt is null)`.as("live"),
          sql<number>`count(*) filter (where favoritedAt is not null and deletedAt is null)`.as(
            "favorited"
          ),
          sql<number>`count(*) filter (where deletedAt is not null)`.as(
            "trashed"
          ),
        ])
        .where("isDeleted", "is not", sqliteTrue)
    ),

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
  /** Every collection row incl. trashed; drives the diff's canonical set
   * (same shape as bookmarks.allIncludingTrashed). */
  allIncludingTrashed: () =>
    createQuery((db) =>
      db.selectFrom("collection").selectAll().orderBy("createdAt", "asc")
    ),

  /** Every version of one collection row. */
  byId: (nodeId: NodeId) =>
    createQuery((db) =>
      db.selectFrom("collection").selectAll().where("id", "=", nodeId)
    ),

  /** Strict descendant ids of one collection, over live and trashed rows —
   * drives subtree trash/restore. Recursive CTE over parentId chains. */
  descendantIds: (collectionId: NodeId) =>
    createQuery((db) =>
      db
        .withRecursive("tree", (cte) =>
          cte
            .selectFrom("collection")
            .select("id")
            .where("parentId", "=", collectionId)
            .unionAll(
              cte
                .selectFrom("tree")
                .innerJoin("collection", "collection.parentId", "tree.id")
                .select("collection.id")
            )
        )
        .selectFrom("tree")
        .select("id")
    ),

  /** All live collections, oldest first; the sidebar tree builds from this. */
  tree: () =>
    createQuery((db) =>
      db
        .selectFrom("collection")
        .selectAll()
        .where("deletedAt", "is", null)
        .orderBy("createdAt", "asc")
    ),
};

export const duplicates = {
  /** Bookmark rows sharing a normalized URL (excluding trashed). Grouped
   * client-side. */
  candidates: () =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .select(["id", "title", "url", "urlNormalized"])
        .where("urlNormalized", "is not", null)
        .where("deletedAt", "is", null)
        .where("isDeleted", "is not", sqliteTrue)
    ),
};

export const mappings = {
  all: () => createQuery((db) => db.selectFrom("mapping").selectAll()),

  forNode: (nodeId: NodeId) =>
    createQuery((db) =>
      db
        .selectFrom("mapping")
        .selectAll()
        .where("nodeId", "=", nodeId)
        .where("removedAt", "is", null)
    ),
};

export const prefs = {
  /** The single _uiPref row, if written yet. */
  current: () => createQuery((db) => db.selectFrom("_uiPref").selectAll()),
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

  status: () =>
    createQuery((db) =>
      db
        .selectFrom("_browserSource")
        .selectAll()
        .where("isDeleted", "is not", sqliteTrue)
    ),
};

export const tags = {
  /** Every bookmarkTag join row incl. soft-removed (for synchronous sheet lookup). */
  allBookmarkTags: () =>
    createQuery((db) =>
      db
        .selectFrom("bookmarkTag")
        .select(["id", "bookmarkId", "removedAt", "tagId"])
    ),

  /** Every tag name incl. trashed, so trashed tags still reserve their name
   * for create/rename validation. */
  allNames: () => createQuery((db) => db.selectFrom("tag").selectAll()),

  /** Join rows for one node incl. soft-removed (drives the picker's toggle
   * and the id-reuse map that makes re-tag resurrect, not duplicate). */
  forNode: (nodeId: NodeId) =>
    createQuery((db) =>
      db
        .selectFrom("bookmarkTag as bt")
        .innerJoin("tag as t", "t.id", "bt.tagId")
        .where("bt.bookmarkId", "=", nodeId)
        .where("t.deletedAt", "is", null)
        .select(["bt.id", "bt.removedAt", "bt.tagId", "t.name"])
    ),

  list: () =>
    createQuery((db) =>
      db
        .selectFrom("tag")
        .selectAll()
        .where("deletedAt", "is", null)
        .orderBy("name", "asc")
    ),

  /** Sidebar rows: live bookmark usage per tag; zero-count tags stay visible. */
  listWithCounts: () =>
    createQuery((db) =>
      db
        .selectFrom("tag as t")
        .leftJoin("bookmarkTag as bt", (join) =>
          join.onRef("bt.tagId", "=", "t.id").on("bt.removedAt", "is", null)
        )
        .leftJoin("bookmark as b", (join) =>
          join
            .onRef("b.id", "=", "bt.bookmarkId")
            .on("b.deletedAt", "is", null)
            .on("b.isDeleted", "is not", sqliteTrue)
        )
        .select([
          "t.id as tagId",
          "t.name",
          sql<number>`count(b.id)`.as("count"),
        ])
        .where("t.deletedAt", "is", null)
        .groupBy("t.id")
        .orderBy(sql`t.name collate nocase asc`)
    ),

  usage: () =>
    createQuery((db) =>
      db.selectFrom("bookmarkTag").selectAll().where("removedAt", "is", null)
    ),
};

export const trash = {
  /** Trashed bookmark count (collections trash separately via the tree). */
  count: () =>
    createQuery((db) =>
      db
        .selectFrom("bookmark")
        .select([sql<number>`count(*)`.as("count")])
        .where("deletedAt", "is not", null)
        .where("isDeleted", "is not", sqliteTrue)
    ),
};
