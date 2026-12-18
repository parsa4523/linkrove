// Row conversions between Evolu query rows and the shapes the ingest diff
// and the UI consume. Evolu query rows type every column nullable (a mid-sync
// row can miss a write) and carry system columns, so the helpers take
// structural shapes and narrow once, here.
import type {
  CanonicalNode,
  MappingRow as IngestMapping,
} from "@linkrove/ingest/diff";
import type {
  BookmarkTagId,
  MappingId,
  NodeId,
  TagId,
} from "@linkrove/schema/ids";

const dateOf = (iso: string | null): Date | null =>
  iso === null ? null : new Date(iso);

export const asNodeId = (value: string): NodeId => value as NodeId;
export const asTagId = (value: string): TagId => value as TagId;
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
    readonly urlNormalized: string | null;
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
    urlNormalized: row.urlNormalized,
  }));
  const collections = collectionRows.map((row) => ({
    deletedAt: dateOf(row.deletedAt),
    id: asNodeId(row.id),
    kind: "collection" as const,
    parentId: row.parentId === null ? null : asNodeId(row.parentId),
    title: row.name ?? "",
    url: null,
    urlNormalized: null,
  }));
  return [...bookmarks, ...collections];
};

/** Narrows mapping rows to the diff MappingRow (Date objects). */
export const ingestMappingsOf = (
  rows: readonly {
    readonly id: string;
    readonly key: string | null;
    readonly lastSeenAt: string | null;
    readonly nodeId: string | null;
  }[]
): IngestMapping[] => {
  const result: IngestMapping[] = [];
  for (const row of rows) {
    const { key, nodeId } = row;
    const lastSeenAt = dateOf(row.lastSeenAt);
    if (key === null || nodeId === null || lastSeenAt === null) {
      continue;
    }
    result.push({
      id: row.id as MappingId,
      key,
      lastSeenAt,
      nodeId: asNodeId(nodeId),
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

/** Extracts the browserClientId stored on a source row (`path`, fallback `id`). */
export const sourceClientIdOf = (view: SourceView): string =>
  view.path === "" ? (view.id.split(":")[1] ?? "") : view.path;
