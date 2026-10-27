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
  /** Flat list of children of one folder, ordered. parentId null = roots. */
  inFolder: (parentId: string | null) =>
    queryDb(
      () => nodes.where({ parentId, ...notTrashed }).orderBy("orderKey", "asc"),
      { deps: [parentId], label: "bookmarks.inFolder" }
    ),

  /** Ordered children including trashed (for trash browsing). */
  inFolderIncludingTrashed: (parentId: string | null) =>
    queryDb(() => nodes.where({ parentId }).orderBy("orderKey", "asc"), {
      deps: [parentId],
      label: "bookmarks.inFolderIncludingTrashed",
    }),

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
  list: () =>
    queryDb(() => tagsTable.where({ deletedAt: null }).orderBy("name", "asc"), {
      label: "tags.list",
    }),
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
            deletedAt: Schema.NullOr(Schema.DateFromMillis),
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
