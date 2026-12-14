// Commit helpers for the bookmark sheet — pure functions with explicit deps
// so the sheet container stays a thin layout shell. All writes go through
// the schema's write builders via applyLibraryWrites.
import { mintBookmarkTagId, newNodeId, newTagId } from "@bookmark/schema/ids";
import {
  MAX_BOOKMARK_TITLE_LEN,
  MAX_DESCRIPTION_LEN,
  MAX_TAG_NAME_LEN,
  MAX_URL_LEN,
} from "@bookmark/schema/schema";
import type { NodeAspectValue, NodeSizeValue } from "@bookmark/schema/schema";
import { normalizeUrl } from "@bookmark/schema/url";
import type { SchemaWrite } from "@bookmark/schema/writes";
import {
  bookmarkPatch,
  bookmarkTagUpsert,
  bookmarkUpsert,
  nowIso,
  tagUpsert,
} from "@bookmark/schema/writes";

import { applyLibraryWrites } from "../../../evolu/apply";
import type { AppEvolu } from "../../../evolu/store";
import { asBookmarkTagId, asNodeId, asTagId } from "../../../lib/library";
import { descendantIdsOf } from "../move-rules";

export interface NodeRow {
  readonly aspect: string | null;
  readonly cardSize?: string | null;
  readonly createdAt: string | null;
  readonly description: string | null;
  readonly favoritedAt: string | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
  readonly url: string;
}

export interface TagNameRow {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly name: string | null;
}

export interface NodeTagRow {
  readonly id: string;
  readonly name: string | null;
  readonly removedAt: string | null;
  readonly tagId: string | null;
}

export interface TreeRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string | null;
}

export interface DuplicateCandidateRow {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string | null;
  readonly url: string | null;
  readonly urlNormalized: string | null;
}

export interface DuplicateMatch {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
  readonly trashed: boolean;
}

const SCHEME_AUTHORITY_RE = /^(?<scheme>[a-z][a-z0-9+.-]*):\/\//iu;
const BARE_HOST_RE =
  /^(?<host>(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+))(?::\d+)?(?:[/?#].*)?$/iu;

/**
 * Normalizes user-entered URLs so bare domains like `github.com/org/repo`
 * become `https://github.com/org/repo` without accepting unsafe schemes.
 */
export const normalizeInputUrl = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "";
  }
  if (SCHEME_AUTHORITY_RE.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("//")) {
    return `https:${trimmed}`;
  }
  if (BARE_HOST_RE.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
};

export const isValidUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname !== ""
    );
  } catch {
    return false;
  }
};

export const displayUrlOf = (value: string): string => {
  try {
    const parsed = new URL(value);
    return parsed.host + parsed.pathname;
  } catch {
    return value;
  }
};

export const savedLabelOf = (createdAt: string | null): string => {
  if (createdAt === null) {
    return "Saved just now";
  }
  return `Saved ${new Date(createdAt).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  })}`;
};

/** Title/description the fetched page metadata should supply, or null to keep user input. */
export const autoTitleTarget = (args: {
  readonly auto: boolean;
  readonly current: string;
  readonly fetched: string | null;
  readonly isEdit: boolean;
}): string | null => {
  if (args.isEdit || args.fetched === null || args.fetched.trim() === "") {
    return null;
  }
  if (args.current !== "" && !args.auto) {
    return null;
  }
  return args.fetched;
};

/** Finds an existing bookmark sharing the same normalized URL (prefers live rows). */
export const findDuplicateBookmark = (
  effectiveUrl: string | null,
  rows: readonly DuplicateCandidateRow[]
): DuplicateMatch | null => {
  if (effectiveUrl === null) {
    return null;
  }
  const target = normalizeUrl(effectiveUrl);
  let archivedMatch: DuplicateMatch | null = null;
  for (const row of rows) {
    const candidate =
      row.urlNormalized ?? (row.url === null ? null : normalizeUrl(row.url));
    if (candidate !== target) {
      continue;
    }
    const match: DuplicateMatch = {
      id: row.id,
      parentId: row.parentId,
      title: row.title ?? "Untitled",
      trashed: row.deletedAt !== null,
    };
    if (!match.trashed) {
      return match;
    }
    archivedMatch ??= match;
  }
  return archivedMatch;
};

/**
 * Toggle one tag on a node. The join id is deterministic
 * (mintBookmarkTagId), so re-tagging resurrects (removedAt back to null)
 * instead of duplicating the row.
 */
export const toggleTag = (
  evolu: AppEvolu,
  rows: readonly NodeTagRow[],
  nodeId: string,
  tagId: string
): void => {
  const active = rows.find(
    (row) => row.tagId === tagId && row.removedAt === null
  );
  const existing = rows.find((row) => row.tagId === tagId);
  const joinId =
    existing === undefined
      ? mintBookmarkTagId(asNodeId(nodeId), asTagId(tagId))
      : asBookmarkTagId(existing.id);
  applyLibraryWrites(evolu, [
    bookmarkTagUpsert(joinId, {
      bookmarkId: asNodeId(nodeId),
      removedAt: active === undefined ? null : nowIso(),
      tagId: asTagId(tagId),
    }),
  ]);
};

export interface AddTagArgs {
  readonly allNames: readonly TagNameRow[];
  readonly mode: "add" | "edit";
  readonly nodeId: string | null;
  readonly nodeTagRows: readonly NodeTagRow[];
  readonly onError: (message: string) => void;
  readonly onPendingAdd: (name: string) => void;
  readonly onReset: () => void;
  readonly onToggle: (tagId: string) => void;
  readonly pendingTags?: readonly string[];
  readonly rawName: string;
  readonly evolu: AppEvolu;
}

export const addTagByName = (args: AddTagArgs): boolean => {
  const trimmed = args.rawName.trim();
  if (trimmed === "") {
    args.onReset();
    return true;
  }
  if (trimmed.length > MAX_TAG_NAME_LEN) {
    args.onError(
      `Tag name must be ${String(MAX_TAG_NAME_LEN)} characters or fewer`
    );
    return false;
  }
  const lowered = trimmed.toLowerCase();
  const clash = args.allNames.find(
    (row) => (row.name ?? "").toLowerCase() === lowered
  );
  if (clash !== undefined && clash.deletedAt !== null) {
    args.onError("Name is reserved by a deleted tag");
    return false;
  }
  if (args.mode === "add") {
    const alreadyPending = (args.pendingTags ?? []).some(
      (name) => name.toLowerCase() === lowered
    );
    if (!alreadyPending) {
      args.onPendingAdd(clash?.name ?? trimmed);
    }
    args.onReset();
    return true;
  }
  if (clash === undefined) {
    const tagId = newTagId();
    const nodeId = asNodeId(args.nodeId ?? "");
    try {
      applyLibraryWrites(args.evolu, [
        tagUpsert(tagId, { name: trimmed }),
        bookmarkTagUpsert(mintBookmarkTagId(nodeId, tagId), {
          bookmarkId: nodeId,
          removedAt: null,
          tagId,
        }),
      ]);
    } catch {
      args.onError("Could not save tag. Check the name and try again.");
      return false;
    }
    args.onReset();
    return true;
  }
  const alreadyActive = args.nodeTagRows.some(
    (row) => row.tagId === clash.id && row.removedAt === null
  );
  if (!alreadyActive) {
    args.onToggle(clash.id);
  }
  args.onReset();
  return true;
};

export interface CommitAddArgs {
  readonly allNames: readonly TagNameRow[];
  readonly aspect?: NodeAspectValue | null;
  readonly cardSize?: NodeSizeValue | null;
  readonly collectionId: string | null;
  readonly coverHeight?: number | null;
  readonly coverWidth?: number | null;
  readonly description?: string | null;
  readonly favorited?: boolean;
  readonly onAdded?: (nodeId: string) => void;
  readonly onClose: () => void;
  readonly pendingTags: readonly string[];
  readonly title: string;
  readonly url: string;
  readonly evolu: AppEvolu;
}

const buildPendingTagWrites = (
  nodeId: ReturnType<typeof newNodeId>,
  pendingTags: readonly string[],
  allNames: readonly TagNameRow[]
): SchemaWrite[] => {
  const writes: SchemaWrite[] = [];
  const seenTagKeys = new Set<string>();
  for (const name of pendingTags) {
    const trimmedName = name.trim().slice(0, MAX_TAG_NAME_LEN);
    const lowered = trimmedName.toLowerCase();
    if (trimmedName === "" || seenTagKeys.has(lowered)) {
      continue;
    }
    seenTagKeys.add(lowered);
    const clash = allNames.find(
      (row) => (row.name ?? "").toLowerCase() === lowered
    );
    if (clash !== undefined && clash.deletedAt === null) {
      const clashTagId = asTagId(clash.id);
      writes.push(
        bookmarkTagUpsert(mintBookmarkTagId(nodeId, clashTagId), {
          bookmarkId: nodeId,
          removedAt: null,
          tagId: clashTagId,
        })
      );
      continue;
    }
    if (clash !== undefined) {
      continue;
    }
    const tagId = newTagId();
    writes.push(
      tagUpsert(tagId, { name: trimmedName }),
      bookmarkTagUpsert(mintBookmarkTagId(nodeId, tagId), {
        bookmarkId: nodeId,
        removedAt: null,
        tagId,
      })
    );
  }
  return writes;
};

export const commitAdd = (args: CommitAddArgs): string | null => {
  const trimmedTitle = args.title.trim().slice(0, MAX_BOOKMARK_TITLE_LEN);
  const normalizedUrl = normalizeInputUrl(args.url);
  if (
    trimmedTitle === "" ||
    !isValidUrl(normalizedUrl) ||
    normalizedUrl.length > MAX_URL_LEN
  ) {
    return null;
  }
  const trimmedDescription = (args.description ?? "")
    .trim()
    .slice(0, MAX_DESCRIPTION_LEN);
  const addNodeId = newNodeId();
  const writes: SchemaWrite[] = [
    bookmarkUpsert(addNodeId, {
      aspect: args.aspect ?? null,
      cardSize: args.cardSize ?? null,
      coverHeight: args.coverHeight ?? null,
      coverWidth: args.coverWidth ?? null,
      deletedAt: null,
      description: trimmedDescription === "" ? null : trimmedDescription,
      favoritedAt: args.favorited === true ? nowIso() : null,
      parentId: args.collectionId === null ? null : asNodeId(args.collectionId),
      title: trimmedTitle,
      url: normalizedUrl,
    }),
    ...buildPendingTagWrites(addNodeId, args.pendingTags, args.allNames),
  ];
  try {
    applyLibraryWrites(args.evolu, writes);
  } catch (error) {
    console.error("[bookmark-sheet] commitAdd failed:", error);
    return null;
  }
  args.onAdded?.(addNodeId);
  args.onClose();
  return addNodeId;
};

export const commitField = (args: {
  readonly description: string;
  readonly node: NodeRow | null;
  readonly onCommit: (args2: {
    description?: string | null;
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly title: string;
  readonly url: string;
}): boolean => {
  if (args.node === null) {
    return false;
  }
  const trimmedTitle = args.title.trim().slice(0, MAX_BOOKMARK_TITLE_LEN);
  const normalizedUrl = normalizeInputUrl(args.url);
  if (
    trimmedTitle === "" ||
    !isValidUrl(normalizedUrl) ||
    normalizedUrl.length > MAX_URL_LEN
  ) {
    return false;
  }
  const trimmedDesc = args.description.trim().slice(0, MAX_DESCRIPTION_LEN);
  const nextDesc = trimmedDesc === "" ? null : trimmedDesc;
  const previousDesc =
    args.node.description === null || args.node.description.trim() === ""
      ? null
      : args.node.description.trim();
  if (
    trimmedTitle === args.node.title &&
    normalizedUrl === args.node.url &&
    nextDesc === previousDesc
  ) {
    return true;
  }
  try {
    args.onCommit({
      description: nextDesc,
      nodeId: args.node.id,
      title: trimmedTitle,
      url: normalizedUrl,
    });
    return true;
  } catch (error) {
    console.error("[bookmark-sheet] commitField failed:", error);
    return false;
  }
};

export const commitAspect = (
  evolu: AppEvolu,
  nodeId: string,
  aspect: NodeAspectValue | null
): void => {
  applyLibraryWrites(evolu, [bookmarkPatch(asNodeId(nodeId), { aspect })]);
};

export const commitCardSize = (
  evolu: AppEvolu,
  nodeId: string,
  cardSize: NodeSizeValue | null
): void => {
  applyLibraryWrites(evolu, [bookmarkPatch(asNodeId(nodeId), { cardSize })]);
};

export const displayTagsOf = (args: {
  readonly edit: boolean;
  readonly nodeTagRows: readonly NodeTagRow[];
  readonly pendingTags: readonly string[];
}): readonly { readonly label: string; readonly tagId: string | null }[] => {
  if (args.edit) {
    return args.nodeTagRows
      .filter((row) => row.removedAt === null)
      .map((row) => ({ label: row.name ?? "", tagId: row.tagId }));
  }
  return args.pendingTags.map((name) => ({ label: name, tagId: null }));
};

export const excludedOf = (
  isEdit: boolean,
  nodeId: string | null,
  treeRows: readonly TreeRow[]
): ReadonlySet<string> => {
  if (!isEdit || nodeId === null) {
    return new Set();
  }
  return new Set(descendantIdsOf(treeRows, nodeId));
};
