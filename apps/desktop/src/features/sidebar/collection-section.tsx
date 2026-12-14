// CollectionSection: the sidebar's collapsible COLLECTIONS accordion — droppable
// rows (dnd-kit), expand/collapse, inline create (root + per-row child) and
// rename. Counts and tone colors are computed by App.
import { useDroppable } from "@dnd-kit/core";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

import { ContextMenuFrame } from "../../ui/context-menu";
import { collectionDroppableId } from "../bookmarks/dnd-context";
import { CollectionContextMenu } from "../context-menu/collection-context-menu";
import { dataAttributeOf } from "../context-menu/target-of";
import { CollectionForm } from "./collection-form";
import { toneColorOf } from "./collection-palette";
import { CollectionRow } from "./collection-row";
import {
  AccordionHeader,
  readAccordionOpenPref,
  writeAccordionOpenPref,
} from "./section-label";

export interface SidebarCollection {
  readonly children: SidebarCollection[];
  readonly count: number;
  readonly id: string;
  readonly title: string;
}

interface CollectionSectionProps {
  readonly activeCollectionId: string | null;
  readonly collections: SidebarCollection[];
  readonly onCreateCollection: (parentId: string | null, title: string) => void;
  readonly onPendingRenameChange: (collectionId: string | null) => void;
  readonly onRenameCollection: (collectionId: string, title: string) => void;
  readonly onRootCreateChange: (open: boolean) => void;
  readonly onSelectCollection: (collectionId: string | null) => void;
  readonly pendingRenameId: string | null;
  /** Ids requested from the subcollection strip's context menu. */
  readonly requestedCreateId: string | null;
  readonly requestedRenameId: string | null;
  readonly onStripRequestChange: (
    createId: string | null,
    renameId: string | null
  ) => void;
  readonly rootCreateOpen: boolean;
}

const titleOf = (title: string): string => (title === "" ? "Untitled" : title);

/** Every id on the path from the root down to (excluding) the given id. */
const ancestorIdsOf = (
  id: string,
  collections: readonly SidebarCollection[]
): string[] => {
  const parentOf = new Map<string, string>();
  const walk = (list: readonly SidebarCollection[]): void => {
    for (const collection of list) {
      for (const child of collection.children) {
        parentOf.set(child.id, collection.id);
      }
      walk(collection.children);
    }
  };
  walk(collections);
  const chain: string[] = [];
  let cursor = parentOf.get(id);
  while (cursor !== undefined) {
    chain.push(cursor);
    cursor = parentOf.get(cursor);
  }
  return chain;
};

const EXPANDED_PREF_KEY = "bookmark.sidebar.expandedCollections";

/** True when the id is the root or anywhere in the subtree. */
const containsId = (collection: SidebarCollection, id: string): boolean =>
  collection.id === id ||
  collection.children.some((child) => containsId(child, id));

const readExpandedPref = (): ReadonlySet<string> => {
  try {
    const raw = localStorage.getItem(EXPANDED_PREF_KEY);
    if (raw === null) {
      return new Set();
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
};

const writeExpandedPref = (ids: ReadonlySet<string>): void => {
  try {
    localStorage.setItem(EXPANDED_PREF_KEY, JSON.stringify([...ids]));
  } catch {
    // Persistence is best-effort; the tree stays usable without it.
  }
};

/** Adds/removes one id in an id-set state, the way the expand toggle does. */
const toggleId = (
  id: string,
  setState: Dispatch<SetStateAction<ReadonlySet<string>>>
): void => {
  setState((previous) => {
    const next = new Set(previous);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    return next;
  });
};

interface DropRowProps {
  readonly active: boolean;
  readonly collection: SidebarCollection;
  readonly "data-id"?: string;
  readonly expanded: boolean;
  readonly onCreateChild: () => void;
  readonly onRename: () => void;
  readonly onSelect: () => void;
  readonly onToggle: () => void;
}

const CollectionDropRow = ({
  active,
  collection,
  "data-id": dataId,
  expanded,
  onCreateChild,
  onRename,
  onSelect,
  onToggle,
}: DropRowProps) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: collection.id, type: "collection" },
    id: collectionDroppableId(collection.id),
  });
  return (
    <div data-collection-id={collection.id} data-id={dataId} ref={setNodeRef}>
      <CollectionRow
        active={active}
        count={collection.count}
        dropping={isOver}
        expanded={expanded}
        hasChildren={collection.children.length > 0}
        onCreateChild={onCreateChild}
        onRename={onRename}
        onSelect={onSelect}
        onToggle={onToggle}
        toneColor={toneColorOf(collection.id)}
        title={titleOf(collection.title)}
      />
    </div>
  );
};

interface CollectionBranchProps {
  readonly activeCollectionId: string | null;
  readonly collection: SidebarCollection;
  readonly creatingIds: ReadonlySet<string>;
  readonly expandedIds: ReadonlySet<string>;
  readonly onCancelCreate: (parentId: string) => void;
  readonly onCancelRename: (collectionId: string) => void;
  readonly onCommitCreate: (parentId: string, title: string) => void;
  readonly onCommitRename: (collectionId: string, title: string) => void;
  readonly onCreateChild: (collectionId: string) => void;
  readonly onSelectCollection: (collectionId: string | null) => void;
  readonly onStartRename: (collectionId: string) => void;
  readonly onToggleExpanded: (collectionId: string) => void;
  readonly renamingIds: ReadonlySet<string>;
}

const CollectionBranch = ({
  activeCollectionId,
  collection,
  creatingIds,
  expandedIds,
  onCancelCreate,
  onCancelRename,
  onCommitCreate,
  onCommitRename,
  onCreateChild,
  onSelectCollection,
  onStartRename,
  onToggleExpanded,
  renamingIds,
}: CollectionBranchProps) => {
  if (renamingIds.has(collection.id)) {
    return (
      <CollectionForm
        data-id={`collection-form-${collection.id}`}
        depth={0}
        initial={collection.title}
        label={`Rename collection ${titleOf(collection.title)}`}
        onCancel={() => {
          onCancelRename(collection.id);
        }}
        onCommit={(title) => {
          onCommitRename(collection.id, title);
        }}
      />
    );
  }
  const expanded = expandedIds.has(collection.id);
  const creatingHere = creatingIds.has(collection.id);
  const showChildren =
    creatingHere || (expanded && collection.children.length > 0);
  return (
    <div className="flex flex-col gap-0.5">
      <CollectionDropRow
        active={activeCollectionId === collection.id}
        collection={collection}
        data-id={`collection-${collection.id}`}
        expanded={expanded}
        onCreateChild={() => {
          onCreateChild(collection.id);
        }}
        onRename={() => {
          onStartRename(collection.id);
        }}
        onSelect={() => {
          onSelectCollection(collection.id);
        }}
        onToggle={() => {
          onToggleExpanded(collection.id);
        }}
      />
      {showChildren ? (
        <div className="border-line/85 ml-3 flex flex-col gap-0.5 border-l pl-2">
          {creatingHere ? (
            <CollectionForm
              data-id={`collection-form-${collection.id}`}
              depth={0}
              label={`New collection inside ${titleOf(collection.title)}`}
              onCancel={() => {
                onCancelCreate(collection.id);
              }}
              onCommit={(title) => {
                onCommitCreate(collection.id, title);
              }}
            />
          ) : null}
          {expanded
            ? collection.children.map((child) => (
                <CollectionBranch
                  activeCollectionId={activeCollectionId}
                  collection={child}
                  creatingIds={creatingIds}
                  expandedIds={expandedIds}
                  key={child.id}
                  onCancelCreate={onCancelCreate}
                  onCancelRename={onCancelRename}
                  onCommitCreate={onCommitCreate}
                  onCommitRename={onCommitRename}
                  onCreateChild={onCreateChild}
                  onSelectCollection={onSelectCollection}
                  onStartRename={onStartRename}
                  onToggleExpanded={onToggleExpanded}
                  renamingIds={renamingIds}
                />
              ))
            : null}
        </div>
      ) : null}
    </div>
  );
};

const COLLECTIONS_OPEN_PREF_KEY = "bookmark.sidebar.collectionsOpen";

export const CollectionSection = ({
  activeCollectionId,
  collections,
  onCreateCollection,
  onPendingRenameChange,
  onRenameCollection,
  onRootCreateChange,
  onSelectCollection,
  pendingRenameId,
  onStripRequestChange,
  requestedCreateId,
  requestedRenameId,
  rootCreateOpen,
}: CollectionSectionProps) => {
  const [open, setOpen] = useState(() =>
    readAccordionOpenPref(COLLECTIONS_OPEN_PREF_KEY)
  );
  const [creatingIds, setCreatingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  // Hydrates once from localStorage: the _uiPref row has no column to spare
  // and the schema package is out of this file's reach.
  const [expandedIds, setExpandedIds] =
    useState<ReadonlySet<string>>(readExpandedPref);
  const [renamingIds, setRenamingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  // Ensure the accordion opens when creating or selecting a collection.
  useEffect(() => {
    if (
      rootCreateOpen ||
      activeCollectionId !== null ||
      pendingRenameId !== null
    ) {
      setOpen(true);
    }
  }, [activeCollectionId, pendingRenameId, rootCreateOpen]);

  // The active collection must stay visible: expand its ancestor chain when
  // the selection changes. A ref keys the run to the selection so a later
  // data refresh never re-expands an ancestor the user just collapsed.
  const lastAutoExpandedRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeCollectionId === null) {
      lastAutoExpandedRef.current = null;
      return;
    }
    if (lastAutoExpandedRef.current === activeCollectionId) {
      return;
    }
    lastAutoExpandedRef.current = activeCollectionId;
    const ancestors = ancestorIdsOf(activeCollectionId, collections);
    setExpandedIds((previous) => {
      const missing = ancestors.filter((id) => !previous.has(id));
      if (missing.length === 0) {
        return previous;
      }
      return new Set([...previous, ...missing]);
    });
  }, [activeCollectionId, collections]);

  // A keyboard/palette create lands here: once the new collection renders,
  // swap its row for the inline rename form and release the pending id.
  useEffect(() => {
    if (pendingRenameId === null) {
      return;
    }
    const exists = collections.some((collection) =>
      containsId(collection, pendingRenameId)
    );
    if (exists) {
      setRenamingIds((previous) => new Set([...previous, pendingRenameId]));
      onPendingRenameChange(null);
    }
  }, [collections, onPendingRenameChange, pendingRenameId]);

  // A context menu on the subcollection strip asks for a row's inline form
  // here: open the section, reveal the row's ancestors, mark it, and release
  // the request.
  useEffect(() => {
    const target = requestedCreateId ?? requestedRenameId;
    if (target === null) {
      return;
    }
    setOpen(true);
    setExpandedIds((previous) => {
      const missing = ancestorIdsOf(target, collections).filter(
        (id) => !previous.has(id)
      );
      return missing.length === 0
        ? previous
        : new Set([...previous, ...missing]);
    });
    setCreatingIds((previous) =>
      requestedCreateId === null
        ? previous
        : new Set([...previous, requestedCreateId])
    );
    setRenamingIds((previous) =>
      requestedRenameId === null
        ? previous
        : new Set([...previous, requestedRenameId])
    );
    onStripRequestChange(null, null);
  }, [collections, onStripRequestChange, requestedCreateId, requestedRenameId]);

  const didMountExpandedRef = useRef(false);
  useEffect(() => {
    if (!didMountExpandedRef.current) {
      didMountExpandedRef.current = true;
      return;
    }
    writeExpandedPref(expandedIds);
  }, [expandedIds]);

  const didMountOpenRef = useRef(false);
  useEffect(() => {
    if (!didMountOpenRef.current) {
      didMountOpenRef.current = true;
      return;
    }
    writeAccordionOpenPref(COLLECTIONS_OPEN_PREF_KEY, open);
  }, [open]);

  /** Expands/collapses one node; persistence runs in the effect above. */
  const toggleExpanded = (id: string): void => {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSectionOpen = (): void => {
    setOpen((previous) => !previous);
  };

  return (
    <section aria-label="Collections">
      <AccordionHeader
        count={collections.length}
        onToggle={toggleSectionOpen}
        open={open}
        title="Collections"
        trailing={
          <button
            aria-label="New collection"
            className="app-no-drag text-ink-faint hover:bg-ink/8 hover:text-ink flex size-5 items-center justify-center rounded-xs"
            onClick={() => {
              setOpen(true);
              onRootCreateChange(true);
            }}
            type="button"
          >
            <Plus className="size-3" strokeWidth={1.8} />
          </button>
        }
      />
      {open ? (
        <ContextMenuFrame<string>
          menu={(collectionId) => (
            <CollectionContextMenu
              collectionId={collectionId}
              onCreateChild={(id) => {
                toggleId(id, setCreatingIds);
              }}
              onStartRename={(id) => {
                toggleId(id, setRenamingIds);
              }}
            />
          )}
          targetOf={(element) => dataAttributeOf(element, "data-collection-id")}
        >
          <div className="flex flex-col gap-0.5">
            {rootCreateOpen ? (
              <CollectionForm
                data-id="collection-form-root"
                depth={0}
                label="New collection"
                onCancel={() => {
                  onRootCreateChange(false);
                }}
                onCommit={(title) => {
                  onRootCreateChange(false);
                  onCreateCollection(null, title);
                }}
              />
            ) : null}
            {collections.map((collection) => (
              <CollectionBranch
                activeCollectionId={activeCollectionId}
                collection={collection}
                creatingIds={creatingIds}
                expandedIds={expandedIds}
                key={collection.id}
                onCancelCreate={(parentId) => {
                  toggleId(parentId, setCreatingIds);
                }}
                onCancelRename={(collectionId) => {
                  toggleId(collectionId, setRenamingIds);
                }}
                onCommitCreate={(parentId, title) => {
                  toggleId(parentId, setCreatingIds);
                  onCreateCollection(parentId, title);
                }}
                onCommitRename={(collectionId, title) => {
                  toggleId(collectionId, setRenamingIds);
                  onRenameCollection(collectionId, title);
                }}
                onCreateChild={(collectionId) => {
                  toggleId(collectionId, setCreatingIds);
                }}
                onSelectCollection={onSelectCollection}
                onStartRename={(collectionId) => {
                  toggleId(collectionId, setRenamingIds);
                }}
                onToggleExpanded={toggleExpanded}
                renamingIds={renamingIds}
              />
            ))}
            {collections.length === 0 && !rootCreateOpen ? (
              <p className="text-ink-faint px-2.5 py-1 text-xs">
                No collections yet.
              </p>
            ) : null}
          </div>
        </ContextMenuFrame>
      ) : null}
    </section>
  );
};
