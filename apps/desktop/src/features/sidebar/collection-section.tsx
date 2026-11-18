// CollectionSection: the sidebar's COLLECTIONS tree — droppable rows (dnd-kit),
// expand/collapse, inline create (root + per-row child) and rename. Counts
// and tone colors are computed by App. The tree renders through one flat
// entry list — the DOM order — wrapped by AnimatedBackground so the hover
// pill slides between rows.
import { useDroppable } from "@dnd-kit/core";
import { useState } from "react";
import type {
  Dispatch,
  MouseEventHandler,
  ReactNode,
  SetStateAction,
} from "react";

import { AnimatedBackground } from "../../ui/animated-background";
import { HOVER_SPRING } from "../../ui/motion";
import { collectionDroppableId } from "../bookmarks/dnd-context";
import { CollectionForm } from "./collection-form";
import { toneColorOf } from "./collection-palette";
import { CollectionRow } from "./collection-row";
import { SectionLabel } from "./section-label";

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
  readonly onRenameCollection: (collectionId: string, title: string) => void;
  readonly onSelectCollection: (collectionId: string | null) => void;
}

const titleOf = (title: string): string => (title === "" ? "Untitled" : title);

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

type CollectionEntry =
  | {
      readonly depth: number;
      readonly kind: "create-form";
      readonly parentId: string | null;
      readonly parentTitle: string;
    }
  | {
      readonly collection: SidebarCollection;
      readonly depth: number;
      readonly kind: "rename-form";
    }
  | {
      readonly collection: SidebarCollection;
      readonly depth: number;
      readonly kind: "row";
    };

/** Flattens one subtree into visible entries, in render order. */
const entriesOf = (
  collection: SidebarCollection,
  creatingIds: ReadonlySet<string>,
  depth: number,
  expandedIds: ReadonlySet<string>,
  renamingIds: ReadonlySet<string>
): CollectionEntry[] => {
  // Today's behavior: while renaming, the row AND its subtree are hidden.
  if (renamingIds.has(collection.id)) {
    return [{ collection, depth, kind: "rename-form" }];
  }
  const createForm: CollectionEntry[] = creatingIds.has(collection.id)
    ? [
        {
          depth: depth + 1,
          kind: "create-form",
          parentId: collection.id,
          parentTitle: collection.title,
        },
      ]
    : [];
  const childEntries = expandedIds.has(collection.id)
    ? collection.children.flatMap((child) =>
        entriesOf(child, creatingIds, depth + 1, expandedIds, renamingIds)
      )
    : [];
  return [...createForm, { collection, depth, kind: "row" }, ...childEntries];
};

interface DropRowProps {
  readonly active: boolean;
  // The injected pill + z-10 content wrapper arrive as children; the row
  // renders after them because the pill paints via z-index, not DOM order.
  readonly children?: ReactNode;
  readonly className?: string;
  readonly collection: SidebarCollection;
  readonly "data-checked"?: string;
  readonly "data-id"?: string;
  readonly depth: number;
  readonly expanded: boolean;
  readonly onCreateChild: () => void;
  readonly onRename: () => void;
  readonly onSelect: () => void;
  readonly onToggle: () => void;
  readonly onMouseEnter?: MouseEventHandler<HTMLDivElement>;
  readonly onMouseLeave?: MouseEventHandler<HTMLDivElement>;
}

const CollectionDropRow = ({
  active,
  children,
  className,
  collection,
  "data-checked": dataChecked,
  "data-id": dataId,
  depth,
  expanded,
  onCreateChild,
  onRename,
  onSelect,
  onToggle,
  onMouseEnter,
  onMouseLeave,
}: DropRowProps) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: collection.id, type: "collection" },
    id: collectionDroppableId(collection.id),
  });
  return (
    <div
      className={className}
      data-checked={dataChecked}
      data-id={dataId}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      ref={setNodeRef}
    >
      {children}
      <CollectionRow
        active={active}
        count={collection.count}
        depth={depth}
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

export const CollectionSection = ({
  activeCollectionId,
  collections,
  onCreateCollection,
  onRenameCollection,
  onSelectCollection,
}: CollectionSectionProps) => {
  const [creating, setCreating] = useState(false);
  const [creatingIds, setCreatingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [renamingIds, setRenamingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const rootEntries = collections.flatMap((collection) =>
    entriesOf(collection, creatingIds, 0, expandedIds, renamingIds)
  );
  const entries: CollectionEntry[] = creating
    ? [
        {
          depth: 0,
          kind: "create-form",
          parentId: null,
          parentTitle: "",
        },
        ...rootEntries,
      ]
    : rootEntries;

  return (
    <section aria-label="Collections">
      <div className="flex items-center justify-between pr-1.5">
        <SectionLabel>Collections</SectionLabel>
        <button
          aria-label="New collection"
          className="text-ink-faint hover:bg-ink/5 hover:text-ink mb-1.5 rounded-md p-1"
          onClick={() => {
            setCreating(true);
          }}
          type="button"
        >
          <svg
            aria-hidden
            className="size-3"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
      <div className="flex flex-col gap-0.5">
        <AnimatedBackground
          className="bg-ink/5 rounded-row -z-10"
          enableHover
          transition={HOVER_SPRING}
        >
          {entries.map((entry) => {
            if (entry.kind === "rename-form") {
              const { collection, depth } = entry;
              return (
                <CollectionForm
                  key={`rename-${collection.id}`}
                  data-id={`collection-form-${collection.id}`}
                  depth={depth}
                  initial={collection.title}
                  label={`Rename collection ${titleOf(collection.title)}`}
                  onCancel={() => {
                    toggleId(collection.id, setRenamingIds);
                  }}
                  onCommit={(title) => {
                    toggleId(collection.id, setRenamingIds);
                    onRenameCollection(collection.id, title);
                  }}
                />
              );
            }
            if (entry.kind === "create-form") {
              return (
                <CollectionForm
                  key={`create-${entry.parentId ?? "root"}`}
                  data-id={
                    entry.parentId === null
                      ? "collection-form-root"
                      : `collection-form-${entry.parentId}`
                  }
                  depth={entry.depth}
                  label={
                    entry.parentId === null
                      ? "New collection"
                      : `New collection inside ${titleOf(entry.parentTitle)}`
                  }
                  onCancel={() => {
                    if (entry.parentId === null) {
                      setCreating(false);
                    } else {
                      toggleId(entry.parentId, setCreatingIds);
                    }
                  }}
                  onCommit={(title) => {
                    if (entry.parentId === null) {
                      setCreating(false);
                      onCreateCollection(null, title);
                    } else {
                      toggleId(entry.parentId, setCreatingIds);
                      onCreateCollection(entry.parentId, title);
                    }
                  }}
                />
              );
            }
            const { collection, depth } = entry;
            return (
              <CollectionDropRow
                key={collection.id}
                active={activeCollectionId === collection.id}
                collection={collection}
                data-id={`collection-${collection.id}`}
                depth={depth}
                expanded={expandedIds.has(collection.id)}
                onCreateChild={() => {
                  toggleId(collection.id, setCreatingIds);
                }}
                onRename={() => {
                  toggleId(collection.id, setRenamingIds);
                }}
                onSelect={() => {
                  onSelectCollection(collection.id);
                }}
                onToggle={() => {
                  toggleId(collection.id, setExpandedIds);
                }}
              />
            );
          })}
        </AnimatedBackground>
        {collections.length === 0 ? (
          <p className="text-ink-faint px-2.5 py-1 text-[11px]">
            No collections yet.
          </p>
        ) : null}
      </div>
    </section>
  );
};
