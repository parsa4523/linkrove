// Pure add-only tree diff: ingests unseen bookmarks from a browser tree or
// live event, deduplicates by normalized URL across all canonical rows (live,
// Archived, and permanently deleted tombstones), and materializes ancestor
// collections on demand only when a non-duplicate bookmark under them is added.
import {
  makeMappingKey,
  mintMappingId,
  mintNodeId,
} from "@bookmark/schema/ids";
import type { MappingId, NodeId } from "@bookmark/schema/ids";
import {
  MAX_BOOKMARK_TITLE_LEN,
  MAX_BROWSER_LEN,
  MAX_COLLECTION_NAME_LEN,
  MAX_EXTERNAL_ID_LEN,
  MAX_MAPPING_KEY_LEN,
  MAX_PROFILE_LEN,
  MAX_URL_LEN,
} from "@bookmark/schema/schema";
import { normalizeUrl } from "@bookmark/schema/url";
import {
  bookmarkUpsert,
  collectionUpsert,
  mappingUpsert,
} from "@bookmark/schema/writes";
import type { SchemaWrite, UpsertWrite } from "@bookmark/schema/writes";

import type {
  CanonicalNode,
  MappingRow,
  ParsedNode,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";

export type {
  CanonicalKind,
  CanonicalNode,
  MappingRow,
  NodeKind,
  ParsedNode,
  RowChange,
  TreeDiffInput,
  TreeDiffResult,
} from "../types.ts";

type DateIso = UpsertWrite<"mapping">["values"]["lastSeenAt"] extends
  | (infer T)
  | null
  | undefined
  ? T
  : never;

type RowChange = SchemaWrite;

const toIso = (date: Date): DateIso => date.toISOString() as DateIso;

const clampPlain = (value: string, maxLen: number): string =>
  value.length > maxLen ? value.slice(0, maxLen) : value;

/** Clamps free text to `maxLen` and trims AFTER slicing so a space landing on
 * the slice boundary never violates Evolu's TrimmedString constraint. Falls
 * back to `fallback` (or "Untitled") when the clamped result is empty. */
const clampText = (
  value: string,
  maxLen: number,
  fallback = "Untitled"
): string => {
  const trimmed = value.trim();
  const sliced =
    trimmed.length > maxLen ? trimmed.slice(0, maxLen).trim() : trimmed;
  if (sliced !== "") {
    return sliced;
  }
  const trimmedFallback = fallback.trim();
  const slicedFallback =
    trimmedFallback.length > maxLen
      ? trimmedFallback.slice(0, maxLen).trim()
      : trimmedFallback;
  return slicedFallback === "" ? "Untitled" : slicedFallback;
};

type BookmarkParsedNode = ParsedNode & { kind: "bookmark"; url: string };
type CollectionParsedNode = ParsedNode & { kind: "collection" };

const isCollectionNode = (node: ParsedNode): node is CollectionParsedNode =>
  node.kind === "collection";

const isValidBookmarkNode = (node: ParsedNode): node is BookmarkParsedNode => {
  if (node.kind !== "bookmark" || node.url === null) {
    return false;
  }
  const trimmed = node.url.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_URL_LEN;
};

const isRowDeleted = (row: CanonicalNode): boolean =>
  row.isDeleted === true || row.isDeleted === 1;

interface AddState {
  readonly browser: string;
  readonly canonicalById: Map<string, CanonicalNode>;
  readonly changes: RowChange[];
  readonly knownUrls: Set<string>;
  readonly mappingById: Map<MappingId, MappingRow>;
  readonly materializedCollections: Map<string, NodeId>;
  readonly nowIso: DateIso;
  readonly parsedCollections: Map<string, CollectionParsedNode>;
  readonly profile: string;
}

/** Returns true only when `nodeId` AND every ancestor collection in
 * `canonicalById` exist, are collections, and are neither archived nor
 * permanently deleted (with cycle guard). */
const isLiveCollection = (state: AddState, nodeId: NodeId): boolean => {
  const visited = new Set<string>();
  let cursor: NodeId | null = nodeId;
  while (cursor !== null) {
    if (visited.has(cursor)) {
      return false;
    }
    visited.add(cursor);
    const row = state.canonicalById.get(cursor);
    if (
      row === undefined ||
      row.kind !== "collection" ||
      row.deletedAt !== null ||
      isRowDeleted(row)
    ) {
      return false;
    }
    cursor = row.parentId;
  }
  return true;
};

/**
 * Resolves a parent collection id for a newly added bookmark or collection,
 * materializing unmapped ancestor collections in root-to-leaf order on demand.
 */
const ensureAncestorChain = (
  state: AddState,
  parentExternalId: string | null
): NodeId | null => {
  const chain: CollectionParsedNode[] = [];
  const visited = new Set<string>();
  let cursor = parentExternalId;
  let baseParentId: NodeId | null = null;

  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    const alreadyMaterialized = state.materializedCollections.get(cursor);
    if (alreadyMaterialized !== undefined) {
      baseParentId = alreadyMaterialized;
      break;
    }
    const mappingKey = makeMappingKey(state.browser, state.profile, cursor);
    const existingMapping = state.mappingById.get(mintMappingId(mappingKey));
    if (existingMapping !== undefined) {
      if (isLiveCollection(state, existingMapping.nodeId)) {
        baseParentId = existingMapping.nodeId;
        break;
      }
      // Existing mapped collection is Archived, deleted, or dangling — place
      // new bookmarks at Library root rather than hiding them.
      baseParentId = null;
      break;
    }
    const col = state.parsedCollections.get(cursor);
    if (col === undefined) {
      break;
    }
    chain.push(col);
    cursor = col.parentExternalId;
  }

  let currentParentId = baseParentId;
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const col = chain[index];
    if (col === undefined) {
      continue;
    }
    const mappingKey = makeMappingKey(
      state.browser,
      state.profile,
      col.externalId
    );
    const mappingId = mintMappingId(mappingKey);
    const nodeId = mintNodeId(mappingKey);
    const name = clampText(col.title, MAX_COLLECTION_NAME_LEN);
    state.changes.push(
      mappingUpsert(mappingId, {
        key: clampPlain(mappingKey, MAX_MAPPING_KEY_LEN),
        lastSeenAt: state.nowIso,
        nodeId,
      }),
      collectionUpsert(nodeId, {
        deletedAt: null,
        externalId: clampPlain(col.externalId, MAX_EXTERNAL_ID_LEN),
        name,
        originClientId: null,
        parentId: currentParentId,
      })
    );
    state.materializedCollections.set(col.externalId, nodeId);
    currentParentId = nodeId;
  }

  return currentParentId;
};

/**
 * Pure add-only ingest diff:
 * - Already-mapped externalIds are skipped (never overwritten or resurrected).
 * - URLs whose normalized form already exists anywhere in `canonical` (live,
 *   Archived, or permanently deleted) are skipped.
 * - Ancestor collections are materialized on demand only when a non-duplicate
 *   bookmark under them is added.
 * - Running again on the materialized state emits zero changes.
 */
export const treeDiff = (input: TreeDiffInput): TreeDiffResult => {
  const { browser, canonical, mappings, now, parsed, profile } = input;
  const safeBrowser = clampPlain(browser, MAX_BROWSER_LEN);
  const safeProfile = clampPlain(profile, MAX_PROFILE_LEN);
  const knownUrls = new Set<string>();
  const canonicalById = new Map<string, CanonicalNode>();

  for (const row of canonical) {
    canonicalById.set(row.id, row);
    if (row.kind !== "bookmark") {
      continue;
    }
    if (row.urlNormalized !== null && row.urlNormalized !== "") {
      knownUrls.add(row.urlNormalized);
    } else if (row.url !== null && row.url !== "") {
      knownUrls.add(normalizeUrl(row.url));
    }
  }

  const mappingById = new Map<MappingId, MappingRow>();
  for (const mapping of mappings) {
    mappingById.set(mapping.id, mapping);
  }

  const parsedCollections = new Map<string, CollectionParsedNode>();
  for (const node of parsed) {
    if (isCollectionNode(node)) {
      parsedCollections.set(node.externalId, node);
    }
  }

  const state: AddState = {
    browser,
    canonicalById,
    changes: [],
    knownUrls,
    mappingById,
    materializedCollections: new Map<string, NodeId>(),
    nowIso: toIso(now),
    parsedCollections,
    profile,
  };

  let skippedCount = 0;

  for (const node of parsed) {
    if (!isValidBookmarkNode(node)) {
      continue;
    }
    const mappingKey = makeMappingKey(browser, profile, node.externalId);
    const mappingId = mintMappingId(mappingKey);
    if (mappingById.has(mappingId)) {
      skippedCount += 1;
      continue;
    }
    const url = node.url.trim();
    const urlNormalized = normalizeUrl(url);
    if (urlNormalized.length > MAX_URL_LEN || knownUrls.has(urlNormalized)) {
      skippedCount += 1;
      continue;
    }

    const parentId = ensureAncestorChain(state, node.parentExternalId);
    const nodeId = mintNodeId(mappingKey);
    const title = clampText(node.title, MAX_BOOKMARK_TITLE_LEN, url);
    const safeMappingKey = clampPlain(mappingKey, MAX_MAPPING_KEY_LEN);

    state.changes.push(
      mappingUpsert(mappingId, {
        key: safeMappingKey,
        lastSeenAt: state.nowIso,
        nodeId,
      }),
      bookmarkUpsert(nodeId, {
        deletedAt: null,
        externalId: clampPlain(node.externalId, MAX_EXTERNAL_ID_LEN),
        originClientId: null,
        parentId,
        sourceBrowser: safeBrowser,
        sourceProfile: safeProfile,
        title,
        url,
      })
    );

    knownUrls.add(urlNormalized);
    mappingById.set(mappingId, {
      id: mappingId,
      key: safeMappingKey,
      lastSeenAt: now,
      nodeId,
    });
  }

  return { changes: state.changes, skippedCount };
};
