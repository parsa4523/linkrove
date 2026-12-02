// Evolu schema: the bookmark library as synced bookmark/collection/tag/
// bookmarkTag/mapping tables plus local-only _browserSource/_uiPref. System
// columns (createdAt/updatedAt/isDeleted/ownerId) exist on every row and are
// not declared here; deletedAt stays a domain column for trash semantics.

import {
  DateIso,
  maxLength,
  NonEmptyTrimmedString,
  NonEmptyTrimmedString1000,
  NonNegativeInt,
  nullOr,
  SqliteBoolean,
  String,
  union,
} from "@evolu/common";
import type { EvoluSchema, IndexesConfig } from "@evolu/common/local-first";

import {
  BookmarkTagIdBrand,
  MappingIdBrand,
  NodeIdBrand,
  SourceIdBrand,
  TagIdBrand,
  UiPrefIdBrand,
} from "./ids.ts";

// Column Types shared with the write builders so validation at the write
// boundary uses the same instances the schema validates.
export const Text2000 = maxLength(2000)(String);
export const Text200 = maxLength(200)(String);
export const Text1200 = maxLength(1200)(String);
export const Text1000 = maxLength(1000)(String);
export const Text100 = maxLength(100)(String);
export const Text50 = maxLength(50)(String);
export const Text20 = maxLength(20)(String);
export const Path1000 = maxLength(1000)(String);
export const Url2000NonEmpty = maxLength(2000)(NonEmptyTrimmedString);
export const Name200NonEmpty = maxLength(200)(NonEmptyTrimmedString);
export const TagName100NonEmpty = maxLength(100)(NonEmptyTrimmedString);

// Per-bookmark cover crop; null = dynamic (cover-native ratio, clamped).
// Ingest upserts never touch it (app-local concern; sync never overwrites it).
export const NodeAspect = union("landscape", "portrait", "square");
export type NodeAspectValue = typeof NodeAspect.Output;

// Per-bookmark card size tier; null = dynamic (content-driven via resolveCardSpec).
// Ingest upserts never touch it (app-local concern; sync never overwrites it).
export const NodeSize = union("compact", "standard", "tall");
export type NodeSizeValue = typeof NodeSize.Output;

export const bookmarkSchema = {
  _browserSource: {
    enabled: SqliteBoolean,
    error: nullOr(Text200),
    id: SourceIdBrand,
    lastIngestAt: nullOr(DateIso),
    path: nullOr(Text1000),
    sourceKey: Text200,
    status: nullOr(Text20),
  },
  _uiPref: {
    gridDensity: nullOr(Text20),
    id: UiPrefIdBrand,
    showTrashed: SqliteBoolean,
    sortMode: Text20,
    theme: Text20,
    viewMode: Text20,
  },
  bookmark: {
    aspect: nullOr(NodeAspect),
    cardSize: nullOr(NodeSize),
    coverHeight: nullOr(NonNegativeInt),
    coverWidth: nullOr(NonNegativeInt),
    deletedAt: nullOr(DateIso),
    description: nullOr(Text2000),
    externalId: nullOr(Text1000),
    favoritedAt: nullOr(DateIso),
    id: NodeIdBrand,
    lastSeenAt: nullOr(DateIso),
    originClientId: nullOr(Text100),
    parentId: nullOr(NodeIdBrand),
    sourceBrowser: nullOr(Text50),
    sourceProfile: nullOr(Text100),
    title: NonEmptyTrimmedString1000,
    url: Url2000NonEmpty,
    urlNormalized: nullOr(Text2000),
  },
  bookmarkTag: {
    bookmarkId: NodeIdBrand,
    id: BookmarkTagIdBrand,
    removedAt: nullOr(DateIso),
    tagId: TagIdBrand,
  },
  collection: {
    deletedAt: nullOr(DateIso),
    externalId: nullOr(Text1000),
    id: NodeIdBrand,
    lastSeenAt: nullOr(DateIso),
    name: Name200NonEmpty,
    originClientId: nullOr(Text100),
    parentId: nullOr(NodeIdBrand),
  },
  mapping: {
    id: MappingIdBrand,
    key: Text1200,
    lastPushedAt: nullOr(DateIso),
    lastPushedHash: nullOr(Text200),
    lastSeenAt: nullOr(DateIso),
    nodeId: NodeIdBrand,
    removedAt: nullOr(DateIso),
  },
  tag: {
    deletedAt: nullOr(DateIso),
    id: TagIdBrand,
    name: TagName100NonEmpty,
  },
} as const satisfies EvoluSchema;

export type BookmarkSchema = typeof bookmarkSchema;

export type BookmarkTableName = keyof BookmarkSchema;

// Indexes are declared at app creation (createEvolu config), never unique —
// concurrent offline writes can violate uniqueness during sync.
export const bookmarkIndexes: IndexesConfig = (create) => [
  create("idx_bookmark_parent_id").on("bookmark").column("parentId"),
  create("idx_bookmark_url_normalized").on("bookmark").column("urlNormalized"),
  create("idx_bookmark_tag_bookmark_id").on("bookmarkTag").column("bookmarkId"),
  create("idx_bookmark_tag_tag_id").on("bookmarkTag").column("tagId"),
  create("idx_collection_parent_id").on("collection").column("parentId"),
  create("idx_mapping_node_id").on("mapping").column("nodeId"),
  create("idx_browser_source_key").on("_browserSource").column("sourceKey"),
];
