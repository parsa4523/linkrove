// Library backup: a versioned JSON file of bookmarks, collections and tag
// names, plus a merge that adds a file's missing rows to the current library.
// Pure functions; the caller loads rows and applies the returned writes.
import {
  createIdFromString,
  DateIso,
  maxLength,
  NonEmptyTrimmedString,
  union,
} from "@evolu/common";

import { mintBookmarkTagId, newTagId, NodeIdBrand } from "./ids.ts";
import type { NodeId, TagId } from "./ids.ts";
import {
  MAX_BOOKMARK_TITLE_LEN,
  MAX_COLLECTION_NAME_LEN,
  MAX_DESCRIPTION_LEN,
  MAX_TAG_NAME_LEN,
  MAX_URL_LEN,
} from "./schema.ts";
import { normalizeUrl } from "./url.ts";
import {
  bookmarkTagUpsert,
  bookmarkUpsert,
  collectionUpsert,
  tagUpsert,
} from "./writes.ts";
import type { SchemaWrite } from "./writes.ts";

// Column Types for the file's fields; mirroring the schema's own limits keeps
// an imported row valid for the write builders.
export const BackupId = maxLength(200)(NonEmptyTrimmedString);
export const BackupUrl = maxLength(MAX_URL_LEN)(NonEmptyTrimmedString);
export const BackupTitle = maxLength(MAX_BOOKMARK_TITLE_LEN)(
  NonEmptyTrimmedString
);
export const BackupName = maxLength(MAX_COLLECTION_NAME_LEN)(
  NonEmptyTrimmedString
);
export const BackupTagName = maxLength(MAX_TAG_NAME_LEN)(NonEmptyTrimmedString);
export const BackupCardSize = union("compact", "standard", "tall");
export const BackupAspect = union("landscape", "portrait", "square");

export const BACKUP_FORMAT = "linkrove-backup" as const;

export const BACKUP_VERSION = 1 as const;

export const BACKUP_MAX_BYTES = 50 * 1024 * 1024;

const backupNodeIdNamespace = createIdFromString("dev.bookmark.backup-node/v1");
const textEncoder = new TextEncoder();

/** One collection as stored in the file. */
export interface BackupCollection {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
}

/** One bookmark as stored in the file. `deletedAt` marks trash. */
export interface BackupBookmark {
  readonly aspect: string | null;
  readonly cardSize: string | null;
  readonly deletedAt: string | null;
  readonly description: string | null;
  readonly favoritedAt: string | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly tags: readonly string[];
  readonly title: string;
  readonly url: string;
}

/** The parsed file. `app` and `format` both carry {@link BACKUP_FORMAT}. */
export interface BackupFile {
  readonly app: typeof BACKUP_FORMAT;
  readonly bookmarks: readonly BackupBookmark[];
  readonly collections: readonly BackupCollection[];
  readonly exportedAt: string;
  readonly format: typeof BACKUP_FORMAT;
  readonly version: typeof BACKUP_VERSION;
}

// Evolu query rows type every column nullable, so the snapshot takes raw rows.

export interface LibraryBookmarkRow {
  readonly aspect: string | null;
  readonly cardSize: string | null;
  readonly deletedAt: string | null;
  readonly description: string | null;
  readonly favoritedAt: string | null;
  readonly id: string;
  readonly isDeleted?: number | null;
  readonly parentId: string | null;
  readonly title: string | null;
  readonly url: string | null;
  readonly urlNormalized: string | null;
}

export interface LibraryCollectionRow {
  readonly deletedAt?: string | null;
  readonly id: string;
  readonly isDeleted?: number | null;
  readonly name: string | null;
  readonly parentId: string | null;
}

export interface LibraryTagRow {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly isDeleted?: number | null;
  readonly name: string | null;
}

export interface LibraryTagJoinRow {
  readonly bookmarkId: string | null;
  readonly isDeleted?: number | null;
  readonly removedAt: string | null;
  readonly tagId: string | null;
}

/** The rows a backup reads: the tables a backup file describes. */
export interface LibrarySnapshot {
  readonly bookmarks: readonly LibraryBookmarkRow[];
  readonly collections: readonly LibraryCollectionRow[];
  readonly tagJoins: readonly LibraryTagJoinRow[];
  readonly tags: readonly LibraryTagRow[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A string field: a valid string as given, `null` for null, else the fallback. */
const textField = (value: unknown, fallback: string | null): string | null => {
  if (typeof value === "string") {
    return value;
  }
  return value === null ? null : fallback;
};

/** A date field kept only when it is a valid ISO-8601 date, else `null`. */
const dateField = (value: unknown): DateIso | null =>
  typeof value === "string" ? DateIso.orNull(value) : null;

/** Validates an `unknown` field with a string Type; `null` when invalid. */
const validText = <T extends string>(
  type: { readonly orNull: (value: string) => T | null },
  value: unknown
): T | null => (typeof value === "string" ? type.orNull(value) : null);

/** Cuts an imported description at the column's limit, as ingest does titles,
 * so an over-long value stays a valid mutation instead of being rejected. */
const clampText = (value: string | null): string | null =>
  value === null || value.length <= MAX_DESCRIPTION_LEN
    ? value
    : value.slice(0, MAX_DESCRIPTION_LEN);

const isLiveCollectionRow = (row: LibraryCollectionRow): boolean =>
  (row.deletedAt === null || row.deletedAt === undefined) &&
  row.isDeleted !== 1;

const parseCollection = (value: unknown): BackupCollection | null => {
  if (!isRecord(value)) {
    return null;
  }
  const id = validText(BackupId, value.id);
  const name = validText(BackupName, value.name);
  if (id === null || name === null) {
    return null;
  }
  return {
    id,
    name,
    parentId: textField(value.parentId, null),
  };
};

const parseBookmark = (value: unknown): BackupBookmark | null => {
  if (!isRecord(value)) {
    return null;
  }
  const id = validText(BackupId, value.id);
  const url = validText(BackupUrl, value.url);
  const title = validText(BackupTitle, value.title);
  if (id === null || url === null || title === null) {
    return null;
  }
  const tagNames = Array.isArray(value.tags) ? value.tags : [];
  return {
    aspect: validText(BackupAspect, value.aspect),
    cardSize: validText(BackupCardSize, value.cardSize),
    deletedAt: dateField(value.deletedAt),
    description: textField(value.description, null),
    favoritedAt: dateField(value.favoritedAt),
    id,
    parentId: textField(value.parentId, null),
    tags: tagNames.flatMap((name) => {
      const valid = validText(BackupTagName, name);
      return valid === null ? [] : [valid];
    }),
    title,
    url,
  };
};

export type ParseBackupResult =
  | { readonly ok: true; readonly value: BackupFile }
  | { readonly error: BackupParseError; readonly ok: false };

export type BackupParseError = "invalid" | "not-a-backup" | "too-large";

/** Parses file text. Malformed rows are dropped; a foreign file is an error. */
export const parseBackup = (text: string): ParseBackupResult => {
  if (
    text.length > BACKUP_MAX_BYTES ||
    (text.length * 3 > BACKUP_MAX_BYTES &&
      textEncoder.encode(text).byteLength > BACKUP_MAX_BYTES)
  ) {
    return { error: "too-large", ok: false };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "invalid", ok: false };
  }
  if (
    !isRecord(json) ||
    json.format !== BACKUP_FORMAT ||
    json.version !== BACKUP_VERSION
  ) {
    return { error: "not-a-backup", ok: false };
  }
  const collections = Array.isArray(json.collections) ? json.collections : [];
  const bookmarks = Array.isArray(json.bookmarks) ? json.bookmarks : [];
  return {
    ok: true,
    value: {
      app: BACKUP_FORMAT,
      bookmarks: bookmarks.flatMap((row) => {
        const parsed = parseBookmark(row);
        return parsed === null ? [] : [parsed];
      }),
      collections: collections.flatMap((row) => {
        const parsed = parseCollection(row);
        return parsed === null ? [] : [parsed];
      }),
      exportedAt: dateField(json.exportedAt) ?? "",
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
    },
  };
};

/** Pre-indexes live tag names per bookmark in O(T + J). */
const indexTagNamesByBookmark = (
  snapshot: LibrarySnapshot
): Map<string, string[]> => {
  const tagById = new Map<string, string>();
  for (const tag of snapshot.tags) {
    if (tag.name !== null && tag.deletedAt === null && tag.isDeleted !== 1) {
      tagById.set(tag.id, tag.name);
    }
  }
  const tagJoinsByBookmark = new Map<string, string[]>();
  for (const join of snapshot.tagJoins) {
    if (
      join.bookmarkId === null ||
      join.tagId === null ||
      join.removedAt !== null ||
      join.isDeleted === 1
    ) {
      continue;
    }
    const name = tagById.get(join.tagId);
    if (name === undefined) {
      continue;
    }
    const existing = tagJoinsByBookmark.get(join.bookmarkId);
    if (existing === undefined) {
      tagJoinsByBookmark.set(join.bookmarkId, [name]);
    } else {
      existing.push(name);
    }
  }
  return tagJoinsByBookmark;
};

/** Builds the file from library rows. Permanently deleted tombstones,
 * archived/deleted collections, and incomplete mid-sync rows are left out. */
export const buildBackup = (
  snapshot: LibrarySnapshot,
  now: Date = new Date()
): BackupFile => {
  const tagJoinsByBookmark = indexTagNamesByBookmark(snapshot);
  return {
    app: BACKUP_FORMAT,
    bookmarks: snapshot.bookmarks.flatMap((row) => {
      if (row.isDeleted === 1) {
        return [];
      }
      const url = validText(BackupUrl, row.url);
      const title = validText(BackupTitle, row.title);
      if (url === null || title === null) {
        return [];
      }
      const tags = (tagJoinsByBookmark.get(row.id) ?? []).toSorted((a, b) =>
        a.localeCompare(b)
      );
      return [
        {
          aspect: validText(BackupAspect, row.aspect),
          cardSize: validText(BackupCardSize, row.cardSize),
          deletedAt: dateField(row.deletedAt),
          description: textField(row.description, null),
          favoritedAt: dateField(row.favoritedAt),
          id: row.id,
          parentId: row.parentId,
          tags,
          title,
          url,
        },
      ];
    }),
    collections: snapshot.collections.flatMap((row) => {
      if (!isLiveCollectionRow(row)) {
        return [];
      }
      const name = validText(BackupName, row.name);
      return name === null
        ? []
        : [{ id: row.id, name, parentId: row.parentId }];
    }),
    exportedAt: now.toISOString(),
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
  };
};

export interface BackupMergePlan {
  /** Writes to apply, parents before children. */
  readonly changes: readonly SchemaWrite[];
  /** File bookmarks dropped for a bad URL or title. */
  readonly droppedCount: number;
  /** File rows already present in the library. */
  readonly skippedCount: number;
}

/** Validates an arbitrary backup id as a real Evolu NodeId; non-Evolu ids
 * (e.g. legacy or hand-crafted strings) are deterministically reminted so
 * applyWrites never rejects them and repeated imports stay idempotent. */
const resolveNodeId = (
  rawId: string,
  remappedIds: Map<string, NodeId>
): NodeId => {
  if (NodeIdBrand.is(rawId)) {
    return rawId;
  }
  const existing = remappedIds.get(rawId);
  if (existing !== undefined) {
    return existing;
  }
  const minted = NodeIdBrand.orThrow(
    createIdFromString(rawId, backupNodeIdNamespace)
  );
  remappedIds.set(rawId, minted);
  return minted;
};

/** Tag ids for the names, reusing live tags by name (case-insensitive) and
 * creating the rest. The created tags' writes come back with the ids. */
const resolveTags = (
  names: readonly string[],
  liveByName: ReadonlyMap<string, TagId>,
  created: Map<string, TagId>
): { readonly changes: SchemaWrite[]; readonly ids: TagId[] } => {
  const ids: TagId[] = [];
  const changes: SchemaWrite[] = [];
  for (const name of names) {
    const key = name.toLowerCase();
    const existing = liveByName.get(key) ?? created.get(key);
    if (existing !== undefined) {
      ids.push(existing);
      continue;
    }
    const id = newTagId();
    created.set(key, id);
    ids.push(id);
    changes.push(tagUpsert(id, { name }));
  }
  return { changes, ids };
};

interface PendingCollection {
  readonly id: NodeId;
  readonly name: string;
  readonly rawParentId: string | null;
}

const resolveCandidateParents = (
  candidates: ReadonlyMap<NodeId, PendingCollection>,
  liveCollectionIds: ReadonlySet<NodeId>,
  remappedIds: Map<string, NodeId>
): Map<NodeId, NodeId | null> => {
  const resolved = new Map<NodeId, NodeId | null>();
  for (const [nodeId, entry] of candidates) {
    if (entry.rawParentId === null) {
      resolved.set(nodeId, null);
      continue;
    }
    const parentId = resolveNodeId(entry.rawParentId, remappedIds);
    const validParent =
      parentId !== nodeId &&
      (liveCollectionIds.has(parentId) || candidates.has(parentId));
    resolved.set(nodeId, validParent ? parentId : null);
  }
  return resolved;
};

/** Emits candidate collections parents-before-children, breaking any cycles. */
const orderCollectionsTopologically = (
  candidates: ReadonlyMap<NodeId, PendingCollection>,
  resolvedParentById: ReadonlyMap<NodeId, NodeId | null>
): { readonly changes: SchemaWrite[]; readonly createdIds: NodeId[] } => {
  const emitted = new Set<NodeId>();
  const changes: SchemaWrite[] = [];
  const createdIds: NodeId[] = [];

  for (const startId of candidates.keys()) {
    if (emitted.has(startId)) {
      continue;
    }
    const path: NodeId[] = [];
    const inPath = new Set<NodeId>();
    let cursor: NodeId | null = startId;
    let cycleBreakAt: NodeId | null = null;

    while (cursor !== null && !emitted.has(cursor) && candidates.has(cursor)) {
      if (inPath.has(cursor)) {
        cycleBreakAt = path.at(-1) ?? null;
        break;
      }
      inPath.add(cursor);
      path.push(cursor);
      cursor = resolvedParentById.get(cursor) ?? null;
    }

    for (let index = path.length - 1; index >= 0; index -= 1) {
      const nodeId = path[index];
      const entry = nodeId === undefined ? undefined : candidates.get(nodeId);
      if (nodeId === undefined || entry === undefined) {
        continue;
      }
      const parentId =
        nodeId === cycleBreakAt
          ? null
          : (resolvedParentById.get(nodeId) ?? null);
      emitted.add(nodeId);
      createdIds.push(nodeId);
      changes.push(
        collectionUpsert(nodeId, {
          deletedAt: null,
          name: entry.name,
          parentId,
        })
      );
    }
  }

  return { changes, createdIds };
};

const planCollections = (
  file: BackupFile,
  existingCollectionIds: ReadonlySet<string>,
  liveCollectionIds: ReadonlySet<NodeId>,
  remappedIds: Map<string, NodeId>
): {
  readonly changes: SchemaWrite[];
  readonly createdIds: readonly NodeId[];
  readonly skippedCount: number;
} => {
  const candidates = new Map<NodeId, PendingCollection>();
  let skippedCount = 0;

  for (const collection of file.collections) {
    const nodeId = resolveNodeId(collection.id, remappedIds);
    if (
      existingCollectionIds.has(collection.id) ||
      existingCollectionIds.has(nodeId) ||
      candidates.has(nodeId)
    ) {
      skippedCount += 1;
      continue;
    }
    candidates.set(nodeId, {
      id: nodeId,
      name: collection.name,
      rawParentId: collection.parentId,
    });
  }

  const resolvedParentById = resolveCandidateParents(
    candidates,
    liveCollectionIds,
    remappedIds
  );
  const { changes, createdIds } = orderCollectionsTopologically(
    candidates,
    resolvedParentById
  );
  return { changes, createdIds, skippedCount };
};

interface LibraryMergeIndex {
  readonly existingCollectionIds: Set<string>;
  readonly knownIds: Set<string>;
  readonly knownUrls: Set<string>;
  readonly liveCollectionIds: Set<NodeId>;
  readonly liveTagsByName: Map<string, TagId>;
}

const indexLibraryForMerge = (library: LibrarySnapshot): LibraryMergeIndex => {
  const knownIds = new Set(library.bookmarks.map((row) => row.id));
  const knownUrls = new Set<string>();
  for (const row of library.bookmarks) {
    const normalized =
      row.urlNormalized ?? (row.url === null ? null : normalizeUrl(row.url));
    if (normalized !== null && normalized !== "") {
      knownUrls.add(normalized);
    }
  }
  const existingCollectionIds = new Set<string>();
  const liveCollectionIds = new Set<NodeId>();
  for (const row of library.collections) {
    existingCollectionIds.add(row.id);
    if (isLiveCollectionRow(row) && NodeIdBrand.is(row.id)) {
      liveCollectionIds.add(row.id);
    }
  }
  const liveTagsByName = new Map<string, TagId>();
  for (const tag of library.tags) {
    if (tag.name !== null && tag.deletedAt === null && tag.isDeleted !== 1) {
      liveTagsByName.set(tag.name.toLowerCase(), tag.id as TagId);
    }
  }
  return {
    existingCollectionIds,
    knownIds,
    knownUrls,
    liveCollectionIds,
    liveTagsByName,
  };
};

/**
 * Plans the merge of a file into the library. Adds what is missing and never
 * overwrites: a bookmark is skipped when its id exists or its normalized URL
 * matches any existing bookmark, trashed or permanently deleted included, the
 * same rule ingest uses. A trashed bookmark imports into trash.
 */
export const planBackupMerge = (
  file: BackupFile,
  library: LibrarySnapshot
): BackupMergePlan => {
  const remappedIds = new Map<string, NodeId>();
  const {
    existingCollectionIds,
    knownIds,
    knownUrls,
    liveCollectionIds,
    liveTagsByName,
  } = indexLibraryForMerge(library);

  const collectionPlan = planCollections(
    file,
    existingCollectionIds,
    liveCollectionIds,
    remappedIds
  );
  const presentLiveCollections = new Set<NodeId>([
    ...liveCollectionIds,
    ...collectionPlan.createdIds,
  ]);

  const createdTags = new Map<string, TagId>();
  const changes: SchemaWrite[] = [...collectionPlan.changes];
  let { skippedCount } = collectionPlan;
  let droppedCount = 0;

  for (const bookmark of file.bookmarks) {
    const url = validText(BackupUrl, bookmark.url);
    const title = validText(BackupTitle, bookmark.title);
    const normalized = url === null ? "" : normalizeUrl(url);
    if (
      url === null ||
      title === null ||
      normalized === "" ||
      normalized.length > MAX_URL_LEN
    ) {
      droppedCount += 1;
      continue;
    }
    const node = resolveNodeId(bookmark.id, remappedIds);
    if (
      knownIds.has(bookmark.id) ||
      knownIds.has(node) ||
      knownUrls.has(normalized)
    ) {
      skippedCount += 1;
      continue;
    }
    const candidateParent =
      bookmark.parentId === null
        ? null
        : resolveNodeId(bookmark.parentId, remappedIds);
    const parentId =
      candidateParent !== null && presentLiveCollections.has(candidateParent)
        ? candidateParent
        : null;
    changes.push(
      bookmarkUpsert(node, {
        aspect: validText(BackupAspect, bookmark.aspect),
        cardSize: validText(BackupCardSize, bookmark.cardSize),
        deletedAt: dateField(bookmark.deletedAt),
        description: clampText(bookmark.description),
        favoritedAt: dateField(bookmark.favoritedAt),
        originClientId: null,
        parentId,
        title,
        url,
      })
    );
    const tagPlan = resolveTags(bookmark.tags, liveTagsByName, createdTags);
    changes.push(...tagPlan.changes);
    for (const tagId of tagPlan.ids) {
      const joinId = mintBookmarkTagId(node, tagId);
      changes.push(
        bookmarkTagUpsert(joinId, {
          bookmarkId: node,
          removedAt: null,
          tagId,
        })
      );
    }
    knownIds.add(bookmark.id);
    knownIds.add(node);
    knownUrls.add(normalized);
  }

  return { changes, droppedCount, skippedCount };
};
