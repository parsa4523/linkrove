// The library mutation handlers: every write App performs (edit, rename,
// create, move, trash/restore, permanent delete, favorite, tag rename/delete).
// All handlers are wrapped in useCallback and read latest snapshot refs so
// child callbacks stay referentially stable across query updates.
import { newNodeId } from "@bookmark/schema/ids";
import {
  bookmarkPatch,
  bookmarkTagUpsert,
  collectionPatch,
  collectionUpsert,
  nowIso,
  tagPatch,
} from "@bookmark/schema/writes";
import { sqliteTrue } from "@evolu/common";
import { useCallback, useEffect, useMemo, useRef } from "react";

import {
  applyChunkedLibraryWrites,
  applyLibraryWrites,
} from "../../evolu/apply";
import type { AppEvolu } from "../../evolu/store";
import type { NodeLiteRow } from "../../lib/library";
import { asBookmarkTagId, asNodeId, asTagId } from "../../lib/library";
import { descendantIdsOf, planMove } from "../bookmarks/move-rules";

export interface LibraryActionsArgs {
  readonly allRows: readonly NodeLiteRow[];
  readonly evolu: AppEvolu;
  /** Fires after a keyboard/palette root collection is minted, so App can
   * switch views and hand the id to the sidebar's inline rename form. */
  readonly onAfterCreate?: (nodeId: string) => void;
  readonly usageRows: readonly {
    readonly bookmarkId: string | null;
    readonly id: string | null;
    readonly tagId: string | null;
  }[];
}

export interface LibraryActions {
  readonly commitEdit: (args: {
    description?: string | null;
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly createCollection: (parentId: string | null, title: string) => string;
  readonly createCollectionThenRename: () => void;
  readonly deleteTag: (tagId: string) => void;
  readonly moveNode: (nodeId: string, collectionId: string | null) => void;
  readonly permanentDeleteNodes: (nodeIds: readonly string[]) => void;
  readonly renameCollection: (collectionId: string, title: string) => void;
  readonly renameTag: (tagId: string, name: string) => void;
  readonly restoreNode: (nodeId: string, force?: boolean) => void;
  readonly toggleFavorite: (nodeId: string, next: boolean) => void;
  readonly trashNode: (nodeId: string) => readonly string[];
}

export const useLibraryActions = (args: LibraryActionsArgs): LibraryActions => {
  const { allRows, evolu, onAfterCreate, usageRows } = args;
  const latestRef = useRef({ allRows, onAfterCreate, usageRows });

  useEffect(() => {
    latestRef.current = { allRows, onAfterCreate, usageRows };
  }, [allRows, onAfterCreate, usageRows]);

  const commitEdit = useCallback(
    (edit: {
      description?: string | null;
      nodeId: string;
      title: string;
      url: string | null;
    }): void => {
      applyLibraryWrites(evolu, [
        bookmarkPatch(asNodeId(edit.nodeId), {
          description: edit.description,
          title: edit.title,
          url: edit.url === null ? undefined : edit.url,
        }),
      ]);
    },
    [evolu]
  );

  const renameCollection = useCallback(
    (collectionId: string, title: string): void => {
      applyLibraryWrites(evolu, [
        collectionPatch(asNodeId(collectionId), { name: title }),
      ]);
    },
    [evolu]
  );

  const createCollection = useCallback(
    (parentId: string | null, title: string): string => {
      const nodeId = newNodeId();
      applyLibraryWrites(evolu, [
        collectionUpsert(nodeId, {
          deletedAt: null,
          name: title,
          parentId: parentId === null ? null : asNodeId(parentId),
        }),
      ]);
      return nodeId;
    },
    [evolu]
  );

  const createCollectionThenRename = useCallback((): void => {
    const nodeId = newNodeId();
    applyLibraryWrites(evolu, [
      collectionUpsert(nodeId, {
        deletedAt: null,
        name: "New collection",
        parentId: null,
      }),
    ]);
    latestRef.current.onAfterCreate?.(nodeId);
  }, [evolu]);

  const moveNode = useCallback(
    (nodeId: string, collectionId: string | null): void => {
      const rows = latestRef.current.allRows;
      const plan = planMove({ collectionId, nodeId, rows });
      if (plan === null) {
        return;
      }
      const node = rows.find((row) => row.id === plan.draggedId);
      if (node === undefined) {
        return;
      }
      applyLibraryWrites(evolu, [
        node.kind === "collection"
          ? collectionPatch(asNodeId(plan.draggedId), {
              parentId: plan.parentId === null ? null : asNodeId(plan.parentId),
            })
          : bookmarkPatch(asNodeId(plan.draggedId), {
              parentId: plan.parentId === null ? null : asNodeId(plan.parentId),
            }),
      ]);
    },
    [evolu]
  );

  const trashNode = useCallback(
    (nodeId: string): readonly string[] => {
      const rows = latestRef.current.allRows;
      const subtree = descendantIdsOf(rows, nodeId);
      const byId = new Map(rows.map((row) => [row.id, row]));
      const ids = [...subtree].filter((id) => {
        const row = byId.get(id);
        return row !== undefined && row.deletedAt === null;
      });
      if (ids.length === 0) {
        return [];
      }
      const deletedAt = nowIso();
      applyChunkedLibraryWrites(
        evolu,
        ids.map((id) => {
          const node = byId.get(id);
          return node?.kind === "collection"
            ? collectionPatch(asNodeId(id), { deletedAt })
            : bookmarkPatch(asNodeId(id), { deletedAt });
        })
      );
      return ids;
    },
    [evolu]
  );

  // Permanent delete via Evolu's `isDeleted` tombstone (keeping `deletedAt`
  // and `urlNormalized` intact so browser re-scans never re-import it).
  const permanentDeleteNodes = useCallback(
    (nodeIds: readonly string[]): void => {
      if (nodeIds.length === 0) {
        return;
      }
      const now = nowIso();
      const byId = new Map(
        latestRef.current.allRows.map((row) => [row.id, row])
      );
      const writes = nodeIds
        .filter((id) => byId.get(id)?.kind === "bookmark")
        .map((id) =>
          bookmarkPatch(asNodeId(id), {
            deletedAt: now,
            isDeleted: sqliteTrue,
          })
        );
      if (writes.length === 0) {
        return;
      }
      applyChunkedLibraryWrites(evolu, writes);
    },
    [evolu]
  );

  const restoreNode = useCallback(
    (nodeId: string, force = false): void => {
      const rows = latestRef.current.allRows;
      const subtree = descendantIdsOf(rows, nodeId);
      const byId = new Map(rows.map((row) => [row.id, row]));
      const ids = force
        ? [...subtree]
        : [...subtree].filter((id) => byId.get(id)?.deletedAt !== null);
      if (ids.length === 0) {
        return;
      }
      applyChunkedLibraryWrites(
        evolu,
        ids.map((id) => {
          const node = byId.get(id);
          return node?.kind === "collection"
            ? collectionPatch(asNodeId(id), { deletedAt: null })
            : bookmarkPatch(asNodeId(id), { deletedAt: null });
        })
      );
    },
    [evolu]
  );

  const toggleFavorite = useCallback(
    (nodeId: string, next: boolean): void => {
      applyLibraryWrites(evolu, [
        bookmarkPatch(asNodeId(nodeId), {
          favoritedAt: next ? nowIso() : null,
        }),
      ]);
    },
    [evolu]
  );

  const renameTag = useCallback(
    (tagId: string, name: string): void => {
      applyLibraryWrites(evolu, [tagPatch(asTagId(tagId), { name })]);
    },
    [evolu]
  );

  const deleteTag = useCallback(
    (tagId: string): void => {
      const now = nowIso();
      const untagWrites = latestRef.current.usageRows
        .filter(
          (row) =>
            row.tagId === tagId &&
            row.id !== null &&
            row.bookmarkId !== null &&
            row.tagId !== null
        )
        .map((row) =>
          bookmarkTagUpsert(asBookmarkTagId(row.id ?? ""), {
            bookmarkId: asNodeId(row.bookmarkId ?? ""),
            removedAt: now,
            tagId: asTagId(row.tagId ?? ""),
          })
        );
      applyChunkedLibraryWrites(evolu, [
        ...untagWrites,
        tagPatch(asTagId(tagId), { deletedAt: now }),
      ]);
    },
    [evolu]
  );

  return useMemo(
    () => ({
      commitEdit,
      createCollection,
      createCollectionThenRename,
      deleteTag,
      moveNode,
      permanentDeleteNodes,
      renameCollection,
      renameTag,
      restoreNode,
      toggleFavorite,
      trashNode,
    }),
    [
      commitEdit,
      createCollection,
      createCollectionThenRename,
      deleteTag,
      moveNode,
      permanentDeleteNodes,
      renameCollection,
      renameTag,
      restoreNode,
      toggleFavorite,
      trashNode,
    ]
  );
};
