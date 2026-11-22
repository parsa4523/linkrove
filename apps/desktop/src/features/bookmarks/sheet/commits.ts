// Commit helpers for the bookmark sheet — pure functions with explicit deps
// so the sheet container stays a thin layout shell. All writes go through
// the schema's write builders via applyLibraryWrites.
import { mintBookmarkTagId, newTagId, newNodeId } from "@bookmark/schema/ids";
import type { NodeAspectValue } from "@bookmark/schema/schema";
import {
  bookmarkTagUpsert,
  bookmarkUpsert,
  bookmarkPatch,
  nowIso,
  tagUpsert,
} from "@bookmark/schema/writes";
import type { SchemaWrite } from "@bookmark/schema/writes";

import { applyLibraryWrites } from "../../../evolu/apply";
import type { AppEvolu } from "../../../evolu/store";
import { asBookmarkTagId, asNodeId, asTagId } from "../../../lib/library";
import { descendantIdsOf } from "../move-rules";

export interface NodeRow {
  readonly aspect: string | null;
  readonly createdAt: string | null;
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

export const isValidUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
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

/** Title the fetched page metadata should supply, or null to keep the user's. */
export const autoTitleTarget = (args: {
  readonly auto: boolean;
  readonly current: string;
  readonly fetched: string | null;
  readonly isEdit: boolean;
}): string | null => {
  if (args.isEdit || args.fetched === null) {
    return null;
  }
  if (args.current !== "" && !args.auto) {
    return null;
  }
  return args.fetched;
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
  readonly rawName: string;
  readonly evolu: AppEvolu;
}

export const addTagByName = (args: AddTagArgs): void => {
  const trimmed = args.rawName.trim();
  if (trimmed === "") {
    return;
  }
  const lowered = trimmed.toLowerCase();
  const clash = args.allNames.find(
    (row) => (row.name ?? "").toLowerCase() === lowered
  );
  if (clash !== undefined && clash.deletedAt !== null) {
    args.onError("Name is reserved by a deleted tag");
    return;
  }
  if (args.mode === "add") {
    args.onPendingAdd(trimmed);
    args.onReset();
    return;
  }
  if (clash === undefined) {
    const tagId = newTagId();
    const nodeId = asNodeId(args.nodeId ?? "");
    applyLibraryWrites(args.evolu, [
      tagUpsert(tagId, { name: trimmed }),
      bookmarkTagUpsert(mintBookmarkTagId(nodeId, tagId), {
        bookmarkId: nodeId,
        removedAt: null,
        tagId,
      }),
    ]);
    args.onReset();
    return;
  }
  args.onToggle(clash.id);
  args.onReset();
};

export interface CommitAddArgs {
  readonly allNames: readonly TagNameRow[];
  readonly collectionId: string | null;
  readonly onClose: () => void;
  readonly pendingTags: readonly string[];
  readonly title: string;
  readonly url: string;
  readonly evolu: AppEvolu;
}

export const commitAdd = (args: CommitAddArgs): void => {
  const trimmedTitle = args.title.trim();
  const trimmedUrl = args.url.trim();
  if (trimmedTitle === "" || !isValidUrl(trimmedUrl)) {
    return;
  }
  const addNodeId = newNodeId();
  const writes: SchemaWrite[] = [
    bookmarkUpsert(addNodeId, {
      deletedAt: null,
      parentId: args.collectionId === null ? null : asNodeId(args.collectionId),
      title: trimmedTitle,
      url: trimmedUrl,
    }),
  ];
  for (const name of args.pendingTags) {
    const clash = args.allNames.find(
      (row) => (row.name ?? "").toLowerCase() === name.toLowerCase()
    );
    if (clash !== undefined && clash.deletedAt === null) {
      const clashTagId = asTagId(clash.id);
      writes.push(
        bookmarkTagUpsert(mintBookmarkTagId(addNodeId, clashTagId), {
          bookmarkId: addNodeId,
          removedAt: null,
          tagId: clashTagId,
        })
      );
      continue;
    }
    const tagId = newTagId();
    writes.push(
      tagUpsert(tagId, { name }),
      bookmarkTagUpsert(mintBookmarkTagId(addNodeId, tagId), {
        bookmarkId: addNodeId,
        removedAt: null,
        tagId,
      })
    );
  }
  applyLibraryWrites(args.evolu, writes);
  args.onClose();
};

export const commitField = (args: {
  readonly node: NodeRow | null;
  readonly onCommit: (args2: {
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly title: string;
  readonly url: string;
}): void => {
  if (args.node === null) {
    return;
  }
  const trimmedTitle = args.title.trim();
  if (trimmedTitle === "") {
    return;
  }
  const trimmedUrl = args.url.trim();
  if (trimmedTitle === args.node.title && trimmedUrl === args.node.url) {
    return;
  }
  args.onCommit({ nodeId: args.node.id, title: trimmedTitle, url: trimmedUrl });
};

export const commitAspect = (
  evolu: AppEvolu,
  nodeId: string,
  aspect: NodeAspectValue | null
): void => {
  applyLibraryWrites(evolu, [bookmarkPatch(asNodeId(nodeId), { aspect })]);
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
