// Named queries (queryDb builders) consumed by the renderer via store.useQuery.
import { queryDb, Schema } from "@livestore/livestore";

import {
  bookmark_tags as bookmarkTags,
  browser_node_map as browserNodeMap,
  browser_sources as browserSources,
  nodes,
  peers,
  tags as tagsTable,
} from "../livestore/tables.ts";

const notTrashed = { deletedAt: null };

export const bookmarks = {
  /** Every row including trashed (flat); drives recursive subtree
   * trash/restore (descendants of a trashed collection are not in `tree`). */
  allIncludingTrashed: () =>
    queryDb(() => nodes.orderBy("orderKey", "asc"), {
      label: "bookmarks.allIncludingTrashed",
    }),

  /** Every version of one row (live or trashed); drives the edit dialog. */
  byId: (nodeId: string) =>
    queryDb(() => nodes.where({ id: nodeId }), {
      deps: [nodeId],
      label: "bookmarks.byId",
    }),

  /** Every favorited live bookmark (flat, newest favorite first), with the
   * sibling tag aggregate used by the card grid. */
  favorites: () =>
    queryDb(
      () => ({
        bindValues: [],
        query: `select n.id, n.kind, n.parentId, n.title, n.url, n.deletedAt, n.orderKey,
  n.aspect, n.createdAt, n.lastSeenAt, n.favoritedAt,
  (select group_concat(t.name, char(31))
     from bookmark_tags bt join tags t on t.id = bt.tagId
    where bt.nodeId = n.id and bt.removedAt is null and t.deletedAt is null) as tagNames
from nodes n
where n.kind = 'bookmark' and n.deletedAt is null and n.favoritedAt is not null
order by n.favoritedAt desc`,
        schema: Schema.Array(
          Schema.Struct({
            aspect: Schema.NullOr(Schema.String),
            createdAt: Schema.NullOr(Schema.DateFromString),
            deletedAt: Schema.NullOr(Schema.DateFromString),
            favoritedAt: Schema.NullOr(Schema.DateFromString),
            id: Schema.String,
            kind: Schema.String,
            lastSeenAt: Schema.NullOr(Schema.DateFromString),
            orderKey: Schema.String,
            parentId: Schema.NullOr(Schema.String),
            tagNames: Schema.NullOr(Schema.String),
            title: Schema.String,
            url: Schema.NullOr(Schema.String),
          })
        ),
      }),
      { label: "bookmarks.favorites" }
    ),

  /** Flat list of children of one collection, ordered. parentId null = roots. */
  inCollection: (parentId: string | null) =>
    queryDb(
      () => nodes.where({ parentId, ...notTrashed }).orderBy("orderKey", "asc"),
      { deps: [parentId], label: "bookmarks.inCollection" }
    ),

  /** Ordered children including trashed (for trash browsing). */
  inCollectionIncludingTrashed: (parentId: string | null) =>
    queryDb(() => nodes.where({ parentId }).orderBy("orderKey", "asc"), {
      deps: [parentId],
      label: "bookmarks.inCollectionIncludingTrashed",
    }),

  /** Tag-filtered children of one collection, with sibling tag names aggregated
   * via unit-separator group_concat (sorted client-side). */
  inCollectionWithTag: (args: {
    readonly includeTrashed: boolean;
    readonly parentId: string | null;
    readonly tagId: string;
  }) =>
    queryDb(
      () => ({
        bindValues: [args.parentId, args.tagId],
        query: `select n.id, n.kind, n.parentId, n.title, n.url, n.deletedAt, n.orderKey,
  n.aspect,
  (select group_concat(t.name, char(31))
     from bookmark_tags bt join tags t on t.id = bt.tagId
    where bt.nodeId = n.id and bt.removedAt is null and t.deletedAt is null) as tagNames
from nodes n
where n.kind = 'bookmark'
  and ${args.includeTrashed ? "1=1" : "n.deletedAt is null"}
  and n.parentId is ?
  and exists (select 1 from bookmark_tags ft
              where ft.nodeId = n.id and ft.tagId = ? and ft.removedAt is null)
order by n.orderKey asc`,
        schema: Schema.Array(
          Schema.Struct({
            aspect: Schema.NullOr(Schema.String),
            deletedAt: Schema.NullOr(Schema.DateFromString),
            id: Schema.String,
            kind: Schema.String,
            orderKey: Schema.String,
            parentId: Schema.NullOr(Schema.String),
            tagNames: Schema.NullOr(Schema.String),
            title: Schema.String,
            url: Schema.NullOr(Schema.String),
          })
        ),
      }),
      {
        deps: [args.parentId, args.tagId, args.includeTrashed ? 1 : 0],
        label: "bookmarks.inCollectionWithTag",
      }
    ),

  /** All live bookmarks carrying one tag (flat, every collection), with the
   * sibling tag aggregate — drives the sidebar tag filter. */
  inTag: (tagId: string) =>
    queryDb(
      () => ({
        bindValues: [tagId],
        query: `select n.id, n.kind, n.parentId, n.title, n.url, n.deletedAt, n.orderKey,
  n.createdAt, n.lastSeenAt,
  (select group_concat(t.name, char(31))
     from bookmark_tags bt join tags t on t.id = bt.tagId
    where bt.nodeId = n.id and bt.removedAt is null and t.deletedAt is null) as tagNames
from nodes n
where n.kind = 'bookmark' and n.deletedAt is null
  and exists (select 1 from bookmark_tags bt
              where bt.nodeId = n.id and bt.tagId = ? and bt.removedAt is null)
order by n.orderKey asc`,
        schema: Schema.Array(
          Schema.Struct({
            createdAt: Schema.NullOr(Schema.DateFromString),
            deletedAt: Schema.NullOr(Schema.DateFromString),
            id: Schema.String,
            kind: Schema.String,
            lastSeenAt: Schema.NullOr(Schema.DateFromString),
            orderKey: Schema.String,
            parentId: Schema.NullOr(Schema.String),
            tagNames: Schema.NullOr(Schema.String),
            title: Schema.String,
            url: Schema.NullOr(Schema.String),
          })
        ),
      }),
      { deps: [tagId], label: "bookmarks.inTag" }
    ),

  /** One row of sidebar counts: live / favorited / trashed bookmarks. */
  libraryCounts: () =>
    queryDb(
      {
        query: `select
  count(*) filter (where deletedAt is null) as live,
  count(*) filter (where favoritedAt is not null and deletedAt is null) as favorited,
  count(*) filter (where deletedAt is not null) as trashed
from nodes where kind = 'bookmark'`,
        schema: Schema.Array(
          Schema.Struct({
            favorited: Schema.Number,
            live: Schema.Number,
            trashed: Schema.Number,
          })
        ),
      },
      { label: "bookmarks.libraryCounts" }
    ),

  /** All non-trashed rows in order (flat); tree built client-side. */
  tree: () =>
    queryDb(() => nodes.where(notTrashed).orderBy("orderKey", "asc"), {
      label: "bookmarks.tree",
    }),
};

export const trash = {
  count: () =>
    queryDb(
      {
        query:
          "select count(*) as count from nodes where deletedAt is not null",
        schema: Schema.Array(Schema.Struct({ count: Schema.Number })),
      },
      { label: "trash.count" }
    ),
};

export const tags = {
  /** Every tag name incl. trashed — `uq_tags_name` has no partial scope, so
   * trashed tags still reserve their name for create/rename validation. */
  allNames: () =>
    queryDb(
      {
        query: "select id, name, deletedAt from tags",
        schema: Schema.Array(
          Schema.Struct({
            deletedAt: Schema.NullOr(Schema.DateFromString),
            id: Schema.String,
            name: Schema.String,
          })
        ),
      },
      { label: "tags.allNames" }
    ),

  /** Join rows for one node including soft-deleted (drives the picker's
   * toggle + the id-reuse map that makes re-tag resurrect, not duplicate). */
  forNode: (nodeId: string) =>
    queryDb(
      () => ({
        bindValues: [nodeId],
        query:
          "select bt.id as bookmarkTagsId, bt.removedAt, bt.tagId, t.name from bookmark_tags bt join tags t on t.id = bt.tagId and t.deletedAt is null where bt.nodeId = ?",
        schema: Schema.Array(
          Schema.Struct({
            bookmarkTagsId: Schema.String,
            name: Schema.String,
            removedAt: Schema.NullOr(Schema.DateFromString),
            tagId: Schema.String,
          })
        ),
      }),
      { deps: [nodeId], label: "tags.forNode" }
    ),

  list: () =>
    queryDb(() => tagsTable.where({ deletedAt: null }).orderBy("name", "asc"), {
      label: "tags.list",
    }),

  /** Sidebar rows: live bookmark usage per tag; zero-count tags stay visible
   * (count(n.id) skips removed joins, trashed nodes, collections, separators). */
  listWithCounts: () =>
    queryDb(
      {
        query: `select t.id as tagId, t.name, count(n.id) as count
from tags t
left join bookmark_tags bt on bt.tagId = t.id and bt.removedAt is null
left join nodes n on n.id = bt.nodeId and n.deletedAt is null and n.kind = 'bookmark'
where t.deletedAt is null
group by t.id
order by t.name collate nocase asc`,
        schema: Schema.Array(
          Schema.Struct({
            count: Schema.Number,
            name: Schema.String,
            tagId: Schema.String,
          })
        ),
      },
      { label: "tags.listWithCounts" }
    ),

  usage: () =>
    queryDb(() => bookmarkTags.where({ removedAt: null }), {
      label: "tags.usage",
    }),
};

export const sources = {
  byId: (sourceId: string) =>
    queryDb(() => browserSources.where({ id: sourceId }), {
      deps: [sourceId],
      label: "sources.byId",
    }),
  status: () =>
    queryDb(() => browserSources.select(), { label: "sources.status" }),
};

export const sync = {
  peers: () =>
    queryDb(() => peers.orderBy("name", "asc"), { label: "sync.peers" }),
};

export const mappings = {
  all: () => queryDb(() => browserNodeMap.select(), { label: "mappings.all" }),
  forNode: (nodeId: string) =>
    queryDb(() => browserNodeMap.where({ nodeId, removedAt: null }), {
      deps: [nodeId],
      label: "mappings.forNode",
    }),
};

export const duplicates = {
  /** Bookmark rows sharing a normalized URL (excluding trashed). Group client-side. */
  candidates: () =>
    queryDb(
      {
        query:
          "select id, title, url, urlNormalized as urlNormalized, deletedAt from nodes where kind = 'bookmark' and urlNormalized is not null and deletedAt is null",
        schema: Schema.Array(
          Schema.Struct({
            deletedAt: Schema.NullOr(Schema.DateFromString),
            id: Schema.String,
            title: Schema.String,
            url: Schema.NullOr(Schema.String),
            urlNormalized: Schema.String,
          })
        ),
      },
      { label: "duplicates.candidates" }
    ),
};

/** Aggregate namespace for ergonomic imports: `import { queries } from "@bookmark/schema/queries"`. */
export const queries = {
  bookmarks,
  duplicates,
  mappings,
  sources,
  sync,
  tags,
  trash,
};
