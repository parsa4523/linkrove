// Move-to modal: picks a destination collection for one node (buildCollectionTree +
// root), filtering the node's own subtree. App commits nodeMoved on pick.
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { useMemo } from "react";

import { useAppStore } from "../../livestore/store";
import { ModalOverlay } from "../../ui/modal-overlay";
import { buildCollectionTree } from "./collection-model";
import type { CollectionNode } from "./collection-model";
import { descendantIdsOf } from "./move-rules";

interface MoveToDialogProps {
  nodeId: string | null;
  onClose: () => void;
  onMove: (collectionId: string | null) => void;
  open: boolean;
}

interface CollectionOptionProps {
  disabled: boolean;
  current: boolean;
  collection: CollectionNode;
  onPick: (collectionId: string) => void;
}

const CollectionOption = ({
  current,
  disabled,
  collection,
  onPick,
}: CollectionOptionProps) => (
  <>
    <button
      className={`w-full truncate rounded-lg px-2 py-1.5 text-left text-sm ${
        disabled
          ? "text-ink-faint/50 cursor-not-allowed"
          : "text-ink-soft hover:bg-surface-muted/60"
      }${current ? " text-ink font-medium" : ""}`}
      disabled={disabled}
      onClick={() => {
        onPick(collection.id);
      }}
      type="button"
    >
      {collection.title === "" ? "Untitled" : collection.title}
    </button>
    {collection.children.map((child) => (
      <div key={child.id} style={{ paddingLeft: "14px" }}>
        <CollectionOption
          current={current}
          disabled={disabled}
          collection={child}
          onPick={onPick}
        />
      </div>
    ))}
  </>
);

export const MoveToDialog = ({
  nodeId,
  onClose,
  onMove,
  open,
}: MoveToDialogProps) => {
  const store = useAppStore();
  const treeRows = store.useQuery(bookmarkQueries.tree());
  const nodeRows = store.useQuery(bookmarkQueries.byId(nodeId ?? ""));
  const [row] = nodeRows;
  const collections = useMemo(() => buildCollectionTree(treeRows), [treeRows]);

  if (!open || nodeId === null || row === undefined) {
    return null;
  }
  const excluded = descendantIdsOf(treeRows, nodeId);

  return (
    <ModalOverlay onClose={onClose}>
      <h2 className="text-ink text-sm font-semibold">Move to…</h2>
      <p className="text-ink-faint mt-1 text-xs">
        {row.title === "" ? "Untitled" : row.title}
      </p>
      <div className="mt-3 flex max-h-72 flex-col gap-0.5 overflow-auto">
        <button
          className={`w-full truncate rounded-lg px-2 py-1.5 text-left text-sm ${
            row.parentId === null
              ? "text-ink-faint/50 cursor-not-allowed"
              : "text-ink-soft hover:bg-surface-muted/60"
          }${row.parentId === null ? " text-ink font-medium" : ""}`}
          disabled={row.parentId === null}
          onClick={() => {
            onMove(null);
            onClose();
          }}
          type="button"
        >
          All bookmarks (top level)
        </button>
        {collections.map((collection) => (
          <CollectionOption
            current={row.parentId === collection.id}
            disabled={excluded.has(collection.id)}
            collection={collection}
            key={collection.id}
            onPick={(collectionId) => {
              onMove(collectionId);
              onClose();
            }}
          />
        ))}
      </div>
      <div className="mt-4 flex justify-end">
        <button
          className="text-ink-soft hover:bg-surface-muted rounded-xl px-3 py-1.5 text-sm"
          onClick={onClose}
          type="button"
        >
          Cancel
        </button>
      </div>
    </ModalOverlay>
  );
};
