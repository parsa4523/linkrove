// Id brands and deterministic id minting. One brand ("Node") covers every id
// that refers to a logical node; literal correlation strings keep their text in
// `key` columns because createIdFromString hashes rather than preserves.

import {
  createId,
  createIdFromString,
  createRandomBytes,
  id,
} from "@evolu/common";

export const NodeIdBrand = id("Node");
export type NodeId = typeof NodeIdBrand.Output;
export const TagIdBrand = id("Tag");
export type TagId = typeof TagIdBrand.Output;
export const BookmarkTagIdBrand = id("BookmarkTag");
export type BookmarkTagId = typeof BookmarkTagIdBrand.Output;
export const MappingIdBrand = id("Mapping");
export type MappingId = typeof MappingIdBrand.Output;
export const SourceIdBrand = id("Source");
export type SourceId = typeof SourceIdBrand.Output;
export const UiPrefIdBrand = id("UiPref");
export type UiPrefId = typeof UiPrefIdBrand.Output;

// Fixed namespaces keep the hash domains of different id kinds apart. They are
// themselves deterministic, so ids stay stable across devices and diff runs.
const nodeIdNamespace = createIdFromString("dev.bookmark.node/v1");
const pairIdNamespace = createIdFromString("dev.bookmark.bookmark-tag/v1");
const sourceIdNamespace = createIdFromString("dev.bookmark.source/v1");
const mappingIdNamespace = createIdFromString("dev.bookmark.mapping/v1");

/**
 * The literal correlation string `${browser}:${profile}:${externalId}` — the
 * value the gateway, actuator, and logs pass around. Stored verbatim in the
 * mapping table's `key` column; the hashed MappingId is for identity only.
 */
export const makeMappingKey = (
  browser: string,
  profile: string,
  externalId: string
): string => `${browser}:${profile}:${externalId}`;

/** The literal `${browser}:${profile}` source key. */
export const makeSourceKey = (browser: string, profile: string): string =>
  `${browser}:${profile}`;

export const mintNodeId = (mappingKey: string): NodeId =>
  NodeIdBrand.orThrow(createIdFromString(mappingKey, nodeIdNamespace));

export const mintMappingId = (mappingKey: string): MappingId =>
  MappingIdBrand.orThrow(createIdFromString(mappingKey, mappingIdNamespace));

export const mintSourceId = (sourceKey: string): SourceId =>
  SourceIdBrand.orThrow(createIdFromString(sourceKey, sourceIdNamespace));

export const mintBookmarkTagId = (
  bookmarkId: NodeId,
  tagId: TagId
): BookmarkTagId =>
  BookmarkTagIdBrand.orThrow(
    createIdFromString(`${bookmarkId}:${tagId}`, pairIdNamespace)
  );

export const newNodeId = (): NodeId =>
  createId<"Node">({ randomBytes: createRandomBytes() });

export const newTagId = (): TagId =>
  createId<"Tag">({ randomBytes: createRandomBytes() });

export const UiPrefRowId: UiPrefId = UiPrefIdBrand.orThrow(
  createIdFromString("ui-prefs")
);
