// Commit helpers for the bookmark sheet — pure functions with explicit deps
// so the sheet container stays a thin layout shell.
import { newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import type { NodeAspectValue } from "@bookmark/schema/livestore/tables";
import { appendOrderKey } from "@bookmark/schema/order";

import type { useAppStore } from "../../../livestore/store";
import { descendantIdsOf } from "../move-rules";

export type SheetStore = ReturnType<typeof useAppStore>;

export interface NodeRow {
  readonly aspect: string | null;
  readonly createdAt: Date | null;
  readonly id: string;
  readonly kind: string;
  readonly parentId: string | null;
  readonly sourceBrowser: string | null;
  readonly sourceProfile: string | null;
  readonly title: string;
  readonly url: string | null;
}

export interface TagNameRow {
  readonly deletedAt: Date | null;
  readonly id: string;
  readonly name: string;
}

export interface NodeTagRow {
  readonly bookmarkTagsId: string;
  readonly name: string;
  readonly removedAt: Date | null;
  readonly tagId: string;
}

export interface TreeRow {
  readonly id: string;
  readonly kind: string;
  readonly parentId: string | null;
  readonly title: string;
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

export const savedLabelOf = (createdAt: Date | null): string => {
  if (createdAt === null) {
    return "Saved just now";
  }
  return `Saved ${createdAt.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  })}`;
};

export const sourceLabelOf = (node: NodeRow): string => {
  if (node.sourceBrowser === null) {
    return "";
  }
  return node.sourceProfile === null
    ? ` · ${node.sourceBrowser}`
    : ` · ${node.sourceBrowser} — ${node.sourceProfile}`;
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

export const toggleTag = (
  store: SheetStore,
  rows: readonly NodeTagRow[],
  nodeId: string,
  tagId: string
): void => {
  const active = rows.find(
    (row) => row.tagId === tagId && row.removedAt === null
  );
  const happenedAt = new Date();
  if (active !== undefined) {
    store.commit(
      events.nodeUntagged({ bookmarkTagsId: active.bookmarkTagsId, happenedAt })
    );
    return;
  }
  const reused = rows.find(
    (row) => row.tagId === tagId && row.removedAt !== null
  );
  store.commit(
    events.nodeTagged({
      // Reusing a removed join row's id resets removedAt (resurrect, not dupe).
      bookmarkTagsId: reused?.bookmarkTagsId ?? newId("bt"),
      happenedAt,
      nodeId,
      tagId,
    })
  );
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
  readonly store: SheetStore;
}

export const addTagByName = (args: AddTagArgs): void => {
  const trimmed = args.rawName.trim();
  if (trimmed === "") {
    return;
  }
  const lowered = trimmed.toLowerCase();
  const clash = args.allNames.find((row) => row.name.toLowerCase() === lowered);
  if (clash !== undefined && clash.deletedAt !== null) {
    args.onError("Name is reserved by a deleted tag");
    return;
  }
  if (args.mode === "add") {
    args.onPendingAdd(trimmed);
    args.onReset();
    return;
  }
  const happenedAt = new Date();
  if (clash === undefined) {
    const tagId = newId("tag");
    args.store.commit(
      events.tagCreated({ happenedAt, name: trimmed, tagId }),
      events.nodeTagged({
        bookmarkTagsId: newId("bt"),
        happenedAt,
        nodeId: args.nodeId ?? "",
        tagId,
      })
    );
    args.onReset();
    return;
  }
  args.onToggle(clash.id);
  args.onReset();
};

export interface CommitAddArgs {
  readonly allNames: readonly TagNameRow[];
  readonly collectionId: string | null;
  readonly siblingOrderKeys: readonly string[];
  readonly clientId: string;
  readonly onClose: () => void;
  readonly pendingTags: readonly string[];
  readonly title: string;
  readonly url: string;
}

export const commitAdd = (store: SheetStore, args: CommitAddArgs): void => {
  const trimmedTitle = args.title.trim();
  const trimmedUrl = args.url.trim();
  if (trimmedTitle === "" || !isValidUrl(trimmedUrl)) {
    return;
  }
  const addNodeId = newId("n");
  const happenedAt = new Date();
  const tagEvents = args.pendingTags.flatMap((name) => {
    const clash = args.allNames.find(
      (row) => row.name.toLowerCase() === name.toLowerCase()
    );
    if (clash !== undefined && clash.deletedAt === null) {
      return [
        events.nodeTagged({
          bookmarkTagsId: newId("bt"),
          happenedAt,
          nodeId: addNodeId,
          tagId: clash.id,
        }),
      ];
    }
    const tagId = newId("tag");
    return [
      events.tagCreated({ happenedAt, name, tagId }),
      events.nodeTagged({
        bookmarkTagsId: newId("bt"),
        happenedAt,
        nodeId: addNodeId,
        tagId,
      }),
    ];
  });
  store.commit(
    events.nodeUpserted({
      externalId: null,
      happenedAt,
      kind: "bookmark",
      nodeId: addNodeId,
      orderKey: appendOrderKey(args.siblingOrderKeys),
      originClientId: store.clientId,
      parentId: args.collectionId,
      sourceBrowser: null,
      sourceProfile: null,
      title: trimmedTitle,
      url: trimmedUrl,
    }),
    ...tagEvents
  );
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
  if (
    trimmedTitle === args.node.title &&
    trimmedUrl === (args.node.url ?? "")
  ) {
    return;
  }
  args.onCommit({ nodeId: args.node.id, title: trimmedTitle, url: trimmedUrl });
};

export const commitAspect = (
  store: SheetStore,
  nodeId: string,
  aspect: NodeAspectValue
): void => {
  store.commit(
    events.nodeAspectSet({ aspect, happenedAt: new Date(), nodeId })
  );
};

export const displayTagsOf = (args: {
  readonly edit: boolean;
  readonly nodeTagRows: readonly NodeTagRow[];
  readonly pendingTags: readonly string[];
}): readonly { readonly label: string; readonly tagId: string | null }[] => {
  if (args.edit) {
    return args.nodeTagRows
      .filter((row) => row.removedAt === null)
      .map((row) => ({ label: row.name, tagId: row.tagId }));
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
