// Row conversions between Evolu query rows and the shapes the ingest diff,
// the actuator, and the UI consume. Evolu query rows type every column
// nullable (a mid-sync row can miss a write) and carry system columns, so
// the helpers take structural shapes and narrow once, here.
import type {
  CanonicalNode,
  MappingRow as IngestMapping,
} from "@bookmark/ingest/diff";
import type {
  BookmarkTagId,
  MappingId,
  NodeId,
  TagId,
} from "@bookmark/schema/ids";

const dateOf = (iso: string | null): Date | null =>
  iso === null ? null : new Date(iso);

/**
 * Upcast of a row-carried id string to the schema's branded NodeId. Values
 * come from query rows or minted ids (genuine brands at runtime); Evolu
 * re-validates on write.
 */
export const asNodeId = (value: string): NodeId => value as NodeId;

/** Upcast of a row-carried id string to the schema's branded TagId. */
export const asTagId = (value: string): TagId => value as TagId;

/** Upcast of a row-carried id string to the schema's branded BookmarkTagId. */
export const asBookmarkTagId = (value: string): BookmarkTagId =>
  value as BookmarkTagId;

/** One row of the merged bookmark+collection view. */
export interface NodeLiteRow {
  readonly deletedAt: Date | null;
  readonly id: string;
  readonly kind: "bookmark" | "collection";
  readonly parentId: string | null;
  readonly title: string;
  readonly url: string | null;
}

/** Narrows a bookmark query row (all columns nullable) to the merged view. */
export const liteOfBookmark = (row: {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string | null;
  readonly url: string | null;
}): NodeLiteRow => ({
  deletedAt: dateOf(row.deletedAt),
  id: row.id,
  kind: "bookmark",
  parentId: row.parentId,
  title: row.title ?? "",
  url: row.url,
});

/** Narrows a collection query row (all columns nullable) to the merged view. */
export const liteOfCollection = (row: {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly name: string | null;
  readonly parentId: string | null;
}): NodeLiteRow => ({
  deletedAt: dateOf(row.deletedAt),
  id: row.id,
  kind: "collection",
  parentId: row.parentId,
  title: row.name ?? "",
  url: null,
});

/** Merges bookmark + collection rows into the diff's canonical shape. */
export const canonicalOf = (
  bookmarkRows: readonly {
    readonly deletedAt: string | null;
    readonly id: string;
    readonly parentId: string | null;
    readonly title: string | null;
    readonly url: string | null;
  }[],
  collectionRows: readonly {
    readonly deletedAt: string | null;
    readonly id: string;
    readonly name: string | null;
    readonly parentId: string | null;
  }[]
): CanonicalNode[] => {
  const bookmarks = bookmarkRows.map((row) => ({
    deletedAt: dateOf(row.deletedAt),
    id: asNodeId(row.id),
    kind: "bookmark" as const,
    parentId: row.parentId === null ? null : asNodeId(row.parentId),
    title: row.title ?? "",
    url: row.url,
  }));
  const collections = collectionRows.map((row) => ({
    deletedAt: dateOf(row.deletedAt),
    id: asNodeId(row.id),
    kind: "collection" as const,
    parentId: row.parentId === null ? null : asNodeId(row.parentId),
    title: row.name ?? "",
    url: null,
  }));
  return [...bookmarks, ...collections];
};

/** Live rows of the merged view (trashed rows excluded). */
export const liveNodesOf = (
  bookmarkRows: readonly {
    readonly deletedAt: string | null;
    readonly id: string;
    readonly parentId: string | null;
    readonly title: string | null;
    readonly url: string | null;
  }[],
  collectionRows: readonly {
    readonly deletedAt: string | null;
    readonly id: string;
    readonly name: string | null;
    readonly parentId: string | null;
  }[]
): NodeLiteRow[] =>
  [
    ...bookmarkRows.map((row) => ({
      deletedAt: dateOf(row.deletedAt),
      id: row.id,
      kind: "bookmark" as const,
      parentId: row.parentId,
      title: row.title ?? "",
      url: row.url,
    })),
    ...collectionRows.map((row) => ({
      deletedAt: dateOf(row.deletedAt),
      id: row.id,
      kind: "collection" as const,
      parentId: row.parentId,
      title: row.name ?? "",
      url: null,
    })),
  ].filter((node) => node.deletedAt === null);

/** Narrows mapping rows to the diff/actuator MappingRow (Date objects). */
export const ingestMappingsOf = (
  rows: readonly {
    readonly id: string;
    readonly key: string | null;
    readonly lastPushedAt: string | null;
    readonly lastPushedHash: string | null;
    readonly lastSeenAt: string | null;
    readonly nodeId: string | null;
    readonly removedAt: string | null;
  }[]
): IngestMapping[] => {
  const result: IngestMapping[] = [];
  for (const row of rows) {
    const { key } = row;
    const { nodeId } = row;
    const lastSeenAt = dateOf(row.lastSeenAt);
    if (key === null || nodeId === null || lastSeenAt === null) {
      continue;
    }
    result.push({
      id: row.id as MappingId,
      key,
      lastPushedAt: dateOf(row.lastPushedAt),
      lastPushedHash: row.lastPushedHash,
      lastSeenAt,
      nodeId: asNodeId(nodeId),
      removedAt: dateOf(row.removedAt),
    });
  }
  return result;
};

/** Narrows a source status row to the sidebar/panel view shape. */
export interface SourceView {
  readonly enabled: boolean;
  readonly error: string | null;
  readonly id: string;
  readonly lastIngestAt: Date | null;
  readonly path: string;
  readonly status: string;
}

/** Narrows a source row (enabled is 0|1|null; nulls narrow to ""). */
export const sourceViewOf = (row: {
  readonly enabled: number | null;
  readonly error: string | null;
  readonly id: string;
  readonly lastIngestAt: string | null;
  readonly path: string | null;
  readonly sourceKey: string | null;
  readonly status: string | null;
}): SourceView => ({
  enabled: row.enabled === 1,
  error: row.error,
  id: row.sourceKey ?? row.id,
  lastIngestAt: dateOf(row.lastIngestAt),
  path: row.path ?? "",
  status: row.status ?? "",
});
