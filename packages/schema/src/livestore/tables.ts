// LiveStore tables: unified node model for collections + bookmarks + separators.
import { Schema, State } from "@livestore/livestore";

export const NodeAspect = Schema.Literals(["landscape", "portrait", "square"]);
export type NodeAspectValue = typeof NodeAspect.Type;

export const NodeKind = Schema.Literals([
  "bookmark",
  "collection",
  "separator",
]);
export type NodeKindValue = typeof NodeKind.Type;

export const nodes = State.SQLite.table({
  columns: {
    // App-local presentation metadata: null = design default crop (4:4.8).
    // sensor/ingest upserts never touch it (see nodeUpserted materializer).
    aspect: State.SQLite.text({ nullable: true }),
    createdAt: State.SQLite.datetime({ default: new Date(0) }),
    deletedAt: State.SQLite.datetime({ nullable: true }),
    externalId: State.SQLite.text({ nullable: true }),
    favoritedAt: State.SQLite.datetime({ nullable: true }),
    id: State.SQLite.text({ primaryKey: true }),
    kind: State.SQLite.text({ default: "bookmark" }),
    lastSeenAt: State.SQLite.datetime({ default: new Date(0) }),
    orderKey: State.SQLite.text({ default: "a1" }),
    originClientId: State.SQLite.text({ nullable: true }),
    parentId: State.SQLite.text({ nullable: true }),
    sourceBrowser: State.SQLite.text({ nullable: true }),
    sourceProfile: State.SQLite.text({ nullable: true }),
    title: State.SQLite.text({ default: "" }),
    updatedAt: State.SQLite.datetime({ default: new Date(0) }),
    url: State.SQLite.text({ nullable: true }),
    urlNormalized: State.SQLite.text({ nullable: true }),
  },
  indexes: [
    { columns: ["parentId", "orderKey"], name: "idx_nodes_parent_order" },
    { columns: ["urlNormalized"], name: "idx_nodes_url" },
    {
      columns: ["sourceBrowser", "sourceProfile", "externalId"],
      isUnique: true,
      name: "uq_nodes_source",
    },
  ],
  name: "nodes",
});

export const browser_node_map = State.SQLite.table({
  columns: {
    id: State.SQLite.text({ primaryKey: true }),
    lastPushedAt: State.SQLite.datetime({ nullable: true }),
    lastPushedHash: State.SQLite.text({ nullable: true }),
    lastSeenAt: State.SQLite.datetime({ default: new Date(0) }),
    nodeId: State.SQLite.text(),
    removedAt: State.SQLite.datetime({ nullable: true }),
  },
  name: "browser_node_map",
});

export const tags = State.SQLite.table({
  columns: {
    createdAt: State.SQLite.datetime({ default: new Date(0) }),
    deletedAt: State.SQLite.datetime({ nullable: true }),
    id: State.SQLite.text({ primaryKey: true }),
    name: State.SQLite.text({ default: "" }),
  },
  indexes: [{ columns: ["name"], isUnique: true, name: "uq_tags_name" }],
  name: "tags",
});

export const bookmark_tags = State.SQLite.table({
  columns: {
    id: State.SQLite.text({ primaryKey: true }),
    nodeId: State.SQLite.text(),
    removedAt: State.SQLite.datetime({ nullable: true }),
    tagId: State.SQLite.text(),
  },
  name: "bookmark_tags",
});

export const browser_sources = State.SQLite.table({
  columns: {
    enabled: State.SQLite.boolean({ default: true }),
    error: State.SQLite.text({ nullable: true }),
    id: State.SQLite.text({ primaryKey: true }),
    lastIngestAt: State.SQLite.datetime({ nullable: true }),
    path: State.SQLite.text({ default: "" }),
    status: State.SQLite.text({ default: "idle" }),
  },
  name: "browser_sources",
});

export const peers = State.SQLite.table({
  columns: {
    id: State.SQLite.text({ primaryKey: true }),
    lastSeenAt: State.SQLite.datetime({ nullable: true }),
    name: State.SQLite.text({ default: "" }),
    originClientId: State.SQLite.text({ nullable: true }),
    platform: State.SQLite.text({ default: "unknown" }),
  },
  name: "peers",
});

export const ui_prefs = State.SQLite.clientDocument({
  default: {
    id: "default",
    value: { showTrashed: false, sortMode: "manual", theme: "system" },
  },
  name: "ui_prefs",
  schema: Schema.Struct({
    showTrashed: Schema.Boolean,
    sortMode: Schema.Literals(["manual", "title", "url", "recently-added"]),
    theme: Schema.Literals(["system", "light", "dark"]),
    // optional in the decoder so prefs persisted before this field existed
    // still decode; writes always include it.
    viewMode: Schema.optional(Schema.Literals(["grid", "list"])),
  }),
});

export const tables = {
  bookmark_tags,
  browser_node_map,
  browser_sources,
  nodes,
  peers,
  tags,
  ui_prefs,
};
