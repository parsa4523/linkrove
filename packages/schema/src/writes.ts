// Typed write builders shared by later phases. Pure data builders: they
// validate free-text inputs with the schema's own column Types, compute
// urlNormalized, and return {table, id, values} objects that src/apply.ts
// turns into evolu.upsert/update calls. Trash = patch {deletedAt}; restore =
// {deletedAt: null}. Evolu throws on explicit undefined values, so builders
// strip undefined keys (absent = column untouched; per-column HLC stamps
// merge, matching the old upsert-by-id materializers).

import {
  DateIso,
  NonEmptyTrimmedString1000,
  NonNegativeInt,
  sqliteFalse,
  sqliteTrue,
} from "@evolu/common";
import type {
  MutationValues,
  SqliteBoolean,
  StandardSchemaV1,
} from "@evolu/common";

import type {
  BookmarkTagId,
  MappingId,
  NodeId,
  SourceId,
  TagId,
  UiPrefId,
} from "./ids.ts";
import {
  Name200NonEmpty,
  TagName100NonEmpty,
  Text100,
  Text1000,
  Text1200,
  Text20,
  Text200,
  Text2000,
  Text50,
  Url2000NonEmpty,
} from "./schema.ts";
import type {
  BookmarkSchema,
  BookmarkTableName,
  NodeAspectValue,
  NodeSizeValue,
} from "./schema.ts";
import { normalizeUrl } from "./url.ts";

type InferId<T extends BookmarkTableName> = StandardSchemaV1.InferOutput<
  BookmarkSchema[T]["id"]
>;

type UpsertValuesOf<T extends BookmarkTableName> = Omit<
  MutationValues<BookmarkSchema[T], "upsert">,
  "id"
>;

type UpdateValuesOf<T extends BookmarkTableName> = Omit<
  MutationValues<BookmarkSchema[T], "update">,
  "id"
>;

export interface UpsertWrite<T extends BookmarkTableName = BookmarkTableName> {
  readonly id: InferId<T>;
  readonly kind: "upsert";
  readonly table: T;
  readonly values: UpsertValuesOf<T>;
}

export interface UpdateWrite<T extends BookmarkTableName = BookmarkTableName> {
  readonly id: InferId<T>;
  readonly kind: "update";
  readonly table: T;
  readonly values: UpdateValuesOf<T>;
}

// Upsert and update shapes per concrete table, so apply.ts can narrow.
export type SchemaWrite =
  | UpsertWrite<"bookmark">
  | UpsertWrite<"bookmarkTag">
  | UpsertWrite<"collection">
  | UpsertWrite<"mapping">
  | UpsertWrite<"tag">
  | UpsertWrite<"_browserSource">
  | UpsertWrite<"_uiPref">
  | UpdateWrite<"bookmark">
  | UpdateWrite<"collection">
  | UpdateWrite<"mapping">
  | UpdateWrite<"tag">
  | UpdateWrite<"_browserSource">;

const stripUndefined = <T extends object>(values: T): T =>
  Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined)
  ) as T;

/** Timestamp helper for later phases: `nowIso()` for writes. */
export const nowIso = (): DateIso => DateIso.orThrow(new Date().toISOString());

// null clears the column (stays null), undefined omits it, a string is
// validated against the column Type.
const optText = <TOut extends string>(
  type: { readonly orThrow: (value: string) => TOut },
  value: string | null | undefined
): TOut | null | undefined => {
  if (value === null || value === undefined) {
    return value;
  }
  return type.orThrow(value);
};

// Same contract as optText for the branded NonNegativeInt columns.
const optNonNegativeInt = (
  value: number | null | undefined
): NonNegativeInt | null | undefined => {
  if (value === null || value === undefined) {
    return value;
  }
  return NonNegativeInt.orThrow(value);
};

export interface BookmarkUpsertInput {
  readonly aspect?: NodeAspectValue | null;
  readonly cardSize?: NodeSizeValue | null;
  readonly coverHeight?: number | null;
  readonly coverWidth?: number | null;
  readonly deletedAt?: DateIso | null;
  readonly description?: string | null;
  readonly externalId?: string | null;
  readonly favoritedAt?: DateIso | null;
  readonly lastSeenAt?: DateIso;
  readonly originClientId?: string | null;
  readonly parentId?: NodeId | null;
  readonly sourceBrowser?: string | null;
  readonly sourceProfile?: string | null;
  readonly title: string;
  readonly url: string;
}

/** Insert-or-update of one bookmark row; urlNormalized follows url. */
export const bookmarkUpsert = (
  id: NodeId,
  input: BookmarkUpsertInput
): UpsertWrite<"bookmark"> => ({
  id,
  kind: "upsert",
  table: "bookmark",
  values: stripUndefined({
    aspect: input.aspect,
    cardSize: input.cardSize,
    coverHeight: optNonNegativeInt(input.coverHeight),
    coverWidth: optNonNegativeInt(input.coverWidth),
    deletedAt: input.deletedAt,
    description: optText(Text2000, input.description),
    externalId: optText(Text1000, input.externalId),
    favoritedAt: input.favoritedAt,
    lastSeenAt: input.lastSeenAt,
    originClientId: optText(Text100, input.originClientId),
    parentId: input.parentId,
    sourceBrowser: optText(Text50, input.sourceBrowser),
    sourceProfile: optText(Text100, input.sourceProfile),
    title: NonEmptyTrimmedString1000.orThrow(input.title),
    url: Url2000NonEmpty.orThrow(input.url),
    urlNormalized: Text2000.orThrow(normalizeUrl(input.url)),
  }),
});

export interface CollectionUpsertInput {
  readonly deletedAt?: DateIso | null;
  readonly externalId?: string | null;
  readonly lastSeenAt?: DateIso;
  readonly name: string;
  readonly originClientId?: string | null;
  readonly parentId?: NodeId | null;
}

/** Insert-or-update of one collection row. No provenance columns: unlike
 * bookmark, the collection table stores none (mapping rows already carry
 * browser/profile in their key). */
export const collectionUpsert = (
  id: NodeId,
  input: CollectionUpsertInput
): UpsertWrite<"collection"> => ({
  id,
  kind: "upsert",
  table: "collection",
  values: stripUndefined({
    deletedAt: input.deletedAt,
    externalId: optText(Text1000, input.externalId),

    lastSeenAt: input.lastSeenAt,
    name: Name200NonEmpty.orThrow(input.name),
    originClientId: optText(Text100, input.originClientId),

    parentId: input.parentId,
  }),
});

/** Insert-or-update of one tag row. */
export const tagUpsert = (
  id: TagId,
  input: { readonly deletedAt?: DateIso | null; readonly name: string }
): UpsertWrite<"tag"> => ({
  id,
  kind: "upsert",
  table: "tag",
  values: stripUndefined({
    deletedAt: input.deletedAt,
    name: TagName100NonEmpty.orThrow(input.name),
  }),
});

/** Insert-or-update of one bookmark-tag join row; removedAt null resurrects
 * (upsert on the deterministic pair id, never a duplicate). */
export const bookmarkTagUpsert = (
  id: BookmarkTagId,
  input: {
    readonly bookmarkId: NodeId;
    readonly removedAt?: DateIso | null;
    readonly tagId: TagId;
  }
): UpsertWrite<"bookmarkTag"> => ({
  id,
  kind: "upsert",
  table: "bookmarkTag",
  values: stripUndefined({
    bookmarkId: input.bookmarkId,
    removedAt: input.removedAt,
    tagId: input.tagId,
  }),
});

/** Insert-or-update of one mapping row; `key` keeps the literal correlation
 * string, id is its hash. Same patch twice = same row state (per-column HLC
 * stamps refresh, values don't change). */
export const mappingUpsert = (
  id: MappingId,
  input: {
    readonly key: string;
    readonly lastPushedAt?: DateIso | null;
    readonly lastPushedHash?: string | null;
    readonly lastSeenAt?: DateIso | null;
    readonly nodeId: NodeId;
    readonly removedAt?: DateIso | null;
  }
): UpsertWrite<"mapping"> => ({
  id,
  kind: "upsert",
  table: "mapping",
  values: stripUndefined({
    key: Text1200.orThrow(input.key),
    lastPushedAt: input.lastPushedAt,
    lastPushedHash: optText(Text200, input.lastPushedHash),

    lastSeenAt: input.lastSeenAt,
    nodeId: input.nodeId,
    removedAt: input.removedAt,
  }),
});

/** Insert-or-update of one local browser source row; enabled is a SQLite
 * 0|1. sourceKey keeps the literal `${browser}:${profile}`. */
export const browserSourceUpsert = (
  id: SourceId,
  input: {
    readonly enabled: boolean;
    readonly error?: string | null;
    readonly isDeleted?: SqliteBoolean;
    readonly lastIngestAt?: DateIso | null;
    readonly path?: string | null;
    readonly sourceKey: string;
    readonly status?: string | null;
  }
): UpsertWrite<"_browserSource"> => ({
  id,
  kind: "upsert",
  table: "_browserSource",
  values: stripUndefined({
    enabled: input.enabled ? sqliteTrue : sqliteFalse,
    error: optText(Text200, input.error),
    isDeleted: input.isDeleted,
    lastIngestAt: input.lastIngestAt,
    path: optText(Text1000, input.path),
    sourceKey: Text200.orThrow(input.sourceKey),
    status: optText(Text20, input.status),
  }),
});

/** Soft-delete a local _browserSource row via Evolu's isDeleted tombstone. */
export const browserSourceDelete = (
  id: SourceId
): UpdateWrite<"_browserSource"> => ({
  id,
  kind: "update",
  table: "_browserSource",
  values: {
    isDeleted: sqliteTrue,
  },
});

/** Insert-or-update of the single local _uiPref row. */
export const uiPrefUpsert = (
  id: UiPrefId,
  input: {
    readonly gridDensity?: string | null;
    readonly showTrashed: boolean;
    readonly sortMode: string;
    readonly theme: string;
    readonly viewMode: string;
  }
): UpsertWrite<"_uiPref"> => ({
  id,
  kind: "upsert",
  table: "_uiPref",
  values: {
    gridDensity: optText(Text20, input.gridDensity) ?? null,
    showTrashed: input.showTrashed ? sqliteTrue : sqliteFalse,
    sortMode: Text20.orThrow(input.sortMode),
    theme: Text20.orThrow(input.theme),
    viewMode: Text20.orThrow(input.viewMode),
  },
});

/** Patch of one bookmark row; an update write, so a missing row changes
 * nothing. Carries trash ({deletedAt}), restore ({deletedAt: null}),
 * favorite, aspect (null = dynamic), cardSize (null = dynamic), cover dims,
 * rename (url brings urlNormalized), and move. */
export const bookmarkPatch = (
  id: NodeId,
  patch: {
    readonly aspect?: NodeAspectValue | null;
    readonly cardSize?: NodeSizeValue | null;
    readonly coverHeight?: number | null;
    readonly coverWidth?: number | null;
    readonly deletedAt?: DateIso | null;
    readonly description?: string | null;
    readonly favoritedAt?: DateIso | null;
    readonly isDeleted?: SqliteBoolean;
    readonly parentId?: NodeId | null;
    readonly title?: string;
    readonly url?: string;
  }
): UpdateWrite<"bookmark"> => ({
  id,
  kind: "update",
  table: "bookmark",
  values: stripUndefined({
    aspect: patch.aspect,
    cardSize: patch.cardSize,
    coverHeight: optNonNegativeInt(patch.coverHeight),
    coverWidth: optNonNegativeInt(patch.coverWidth),
    deletedAt: patch.deletedAt,
    description: optText(Text2000, patch.description),
    favoritedAt: patch.favoritedAt,
    isDeleted: patch.isDeleted,
    parentId: patch.parentId,
    title:
      patch.title === undefined
        ? undefined
        : NonEmptyTrimmedString1000.orThrow(patch.title),
    url:
      patch.url === undefined ? undefined : Url2000NonEmpty.orThrow(patch.url),
    urlNormalized:
      patch.url === undefined
        ? undefined
        : Text2000.orThrow(normalizeUrl(patch.url)),
  }),
});

/** Patch of one collection row: trash/restore, rename, move. */
export const collectionPatch = (
  id: NodeId,
  patch: {
    readonly deletedAt?: DateIso | null;
    readonly name?: string;
    readonly parentId?: NodeId | null;
  }
): UpdateWrite<"collection"> => ({
  id,
  kind: "update",
  table: "collection",
  values: stripUndefined({
    deletedAt: patch.deletedAt,
    name:
      patch.name === undefined
        ? undefined
        : Name200NonEmpty.orThrow(patch.name),
    parentId: patch.parentId,
  }),
});

/** Patch of one tag row: rename or trash. */
export const tagPatch = (
  id: TagId,
  patch: { readonly deletedAt?: DateIso | null; readonly name?: string }
): UpdateWrite<"tag"> => ({
  id,
  kind: "update",
  table: "tag",
  values: stripUndefined({
    deletedAt: patch.deletedAt,
    name:
      patch.name === undefined
        ? undefined
        : TagName100NonEmpty.orThrow(patch.name),
  }),
});

/** Patch of one mapping row: the actuator ack path refreshes lastPushedAt /
 * lastPushedHash / removedAt without creating a mapping. */
export const mappingPatch = (
  id: MappingId,
  patch: {
    readonly lastPushedAt?: DateIso | null;
    readonly lastPushedHash?: string | null;
    readonly lastSeenAt?: DateIso | null;
    readonly removedAt?: DateIso | null;
  }
): UpdateWrite<"mapping"> => ({
  id,
  kind: "update",
  table: "mapping",
  values: stripUndefined({
    lastPushedAt: patch.lastPushedAt,
    lastPushedHash: optText(Text200, patch.lastPushedHash),
    lastSeenAt: patch.lastSeenAt,
    removedAt: patch.removedAt,
  }),
});
