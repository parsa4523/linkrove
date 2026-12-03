// Library backup: a versioned JSON file of bookmarks, collections and tag
// names, plus a merge that adds a file's missing rows to the current library.
// Pure functions; the caller loads rows and applies the returned writes.
import {
  DateIso,
  maxLength,
  NonEmptyTrimmedString,
  union,
} from "@evolu/common";

import { mintBookmarkTagId, newTagId } from "./ids.ts";
import type { NodeId, TagId } from "./ids.ts";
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
export const BackupUrl = maxLength(2000)(NonEmptyTrimmedString);
export const BackupTitle = maxLength(1000)(NonEmptyTrimmedString);
export const BackupName = maxLength(200)(NonEmptyTrimmedString);
export const BackupTagName = maxLength(100)(NonEmptyTrimmedString);
export const BackupCardSize = union("compact", "standard", "tall");
export const BackupAspect = union("landscape", "portrait", "square");

export const BACKUP_FORMAT = "bookmark-backup" as const;

export const BACKUP_VERSION = 1 as const;

export const BACKUP_MAX_BYTES = 50 * 1024 * 1024;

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
  readonly parentId: string | null;
  readonly title: string | null;
  readonly url: string | null;
  readonly urlNormalized: string | null;
}

export interface LibraryCollectionRow {
  readonly id: string;
  readonly name: string | null;
  readonly parentId: string | null;
}

export interface LibraryTagRow {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly name: string | null;
}

export interface LibraryTagJoinRow {
  readonly bookmarkId: string | null;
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

const MAX_DESCRIPTION_LEN = 2000;

/** Cuts an imported description at the column's limit, as ingest does titles,
 * so an over-long value stays a valid mutation instead of being rejected. */
const clampText = (value: string | null): string | null =>
  value === null || value.length <= MAX_DESCRIPTION_LEN
    ? value
    : value.slice(0, MAX_DESCRIPTION_LEN);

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
  if (text.length > BACKUP_MAX_BYTES) {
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

/** Names of a bookmark's attached, live tags, in tag-name order. */
const tagNamesOf = (
  bookmarkId: string,
  snapshot: LibrarySnapshot
): string[] => {
  const tagById = new Map<string, string>();
  for (const tag of snapshot.tags) {
    if (tag.name !== null && tag.deletedAt === null) {
      tagById.set(tag.id, tag.name);
    }
  }
  const names: string[] = [];
  for (const join of snapshot.tagJoins) {
    if (join.bookmarkId !== bookmarkId || join.removedAt !== null) {
      continue;
    }
    const name = join.tagId === null ? null : tagById.get(join.tagId);
    if (name !== null && name !== undefined) {
      names.push(name);
    }
  }
  return names.toSorted((a, b) => a.localeCompare(b));
};

/** Builds the file from library rows. Rows mid-sync that miss their required
 * fields (a bookmark without a URL) are left out. */
export const buildBackup = (
  snapshot: LibrarySnapshot,
  now: Date = new Date()
): BackupFile => ({
  app: BACKUP_FORMAT,
  bookmarks: snapshot.bookmarks.flatMap((row) => {
    const url = validText(BackupUrl, row.url);
    const title = validText(BackupTitle, row.title);
    if (url === null || title === null) {
      return [];
    }
    return [
      {
        aspect: validText(BackupAspect, row.aspect),
        cardSize: validText(BackupCardSize, row.cardSize),
        deletedAt: dateField(row.deletedAt),
        description: textField(row.description, null),
        favoritedAt: dateField(row.favoritedAt),
        id: row.id,
        parentId: row.parentId,
        tags: tagNamesOf(row.id, snapshot),
        title,
        url,
      },
    ];
  }),
  collections: snapshot.collections.flatMap((row) => {
    const name = validText(BackupName, row.name);
    return name === null ? [] : [{ id: row.id, name, parentId: row.parentId }];
  }),
  exportedAt: now.toISOString(),
  format: BACKUP_FORMAT,
  version: BACKUP_VERSION,
});

export interface BackupMergePlan {
  /** Writes to apply, parents before children. */
  readonly changes: readonly SchemaWrite[];
  /** File bookmarks dropped for a bad URL or title. */
  readonly droppedCount: number;
  /** File rows already present in the library. */
  readonly skippedCount: number;
}

/** Tag ids for the names, reusing live tags by name (case-insensitive) and
 * creating the rest. The created tags' writes come back with the ids. */
const resolveTags = (
  names: readonly string[],
  tags: readonly LibraryTagRow[],
  created: Map<string, TagId>
): { readonly changes: SchemaWrite[]; readonly ids: TagId[] } => {
  const liveByName = new Map<string, TagId>();
  for (const tag of tags) {
    if (tag.name !== null && tag.deletedAt === null) {
      liveByName.set(tag.name.toLowerCase(), tag.id as TagId);
    }
  }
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

const asNodeId = (value: string): NodeId => value as NodeId;

const planCollections = (
  file: BackupFile,
  current: ReadonlySet<string>
): { readonly changes: SchemaWrite[]; readonly skippedCount: number } => {
  const present = new Set(current);
  const changes: SchemaWrite[] = [];
  let skippedCount = 0;
  const byId = new Map(
    file.collections.map((collection) => [collection.id, collection])
  );
  for (const collection of file.collections) {
    if (present.has(collection.id)) {
      skippedCount += 1;
      continue;
    }
    const orphan =
      collection.parentId !== null &&
      !present.has(collection.parentId) &&
      !byId.has(collection.parentId);
    const parentId = orphan ? null : collection.parentId;
    changes.push(
      collectionUpsert(asNodeId(collection.id), {
        deletedAt: null,
        name: collection.name,
        parentId: parentId === null ? null : asNodeId(parentId),
      })
    );
    present.add(collection.id);
  }
  return { changes, skippedCount };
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
  const knownIds = new Set(library.bookmarks.map((row) => row.id));
  const knownUrls = new Set<string>();
  for (const row of library.bookmarks) {
    const normalized =
      row.urlNormalized ?? (row.url === null ? null : normalizeUrl(row.url));
    if (normalized !== null && normalized !== "") {
      knownUrls.add(normalized);
    }
  }
  const collectionIds = new Set(library.collections.map((row) => row.id));
  const collectionPlan = planCollections(file, collectionIds);
  const presentCollections = new Set([
    ...collectionIds,
    ...collectionPlan.changes.map(
      (write) => (write as { readonly id: string }).id
    ),
  ]);

  const createdTags = new Map<string, TagId>();
  const changes: SchemaWrite[] = [...collectionPlan.changes];
  let { skippedCount } = collectionPlan;
  let droppedCount = 0;

  for (const bookmark of file.bookmarks) {
    const url = validText(BackupUrl, bookmark.url);
    const title = validText(BackupTitle, bookmark.title);
    const normalized = url === null ? "" : normalizeUrl(url);
    if (url === null || title === null || normalized === "") {
      droppedCount += 1;
      continue;
    }
    if (knownIds.has(bookmark.id) || knownUrls.has(normalized)) {
      skippedCount += 1;
      continue;
    }
    const parentId =
      bookmark.parentId !== null && presentCollections.has(bookmark.parentId)
        ? bookmark.parentId
        : null;
    const node = asNodeId(bookmark.id);
    changes.push(
      bookmarkUpsert(node, {
        aspect: validText(BackupAspect, bookmark.aspect),
        cardSize: validText(BackupCardSize, bookmark.cardSize),
        deletedAt: dateField(bookmark.deletedAt),
        description: clampText(bookmark.description),
        favoritedAt: dateField(bookmark.favoritedAt),
        originClientId: null,
        parentId: parentId === null ? null : asNodeId(parentId),
        title,
        url,
      })
    );
    const tagPlan = resolveTags(bookmark.tags, library.tags, createdTags);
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
    knownUrls.add(normalized);
  }

  return { changes, droppedCount, skippedCount };
};
