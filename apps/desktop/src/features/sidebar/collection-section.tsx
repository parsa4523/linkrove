// CollectionSection: the sidebar's COLLECTIONS tree — droppable rows (dnd-kit),
// expand/collapse, inline create (root + per-row child) and rename. Counts
// and tone colors are computed by App.
import { useDroppable } from "@dnd-kit/core";
import { useState } from "react";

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

interface BranchProps {
  readonly activeCollectionId: string | null;
  readonly depth: number;
  readonly expandedIds: ReadonlySet<string>;
  readonly collection: SidebarCollection;
  readonly onCreateCollection: (parentId: string | null, title: string) => void;
  readonly onRenameCollection: (collectionId: string, title: string) => void;
  readonly onSelectCollection: (collectionId: string | null) => void;
  readonly onToggle: (collectionId: string) => void;
}

const CollectionBranch = ({
  activeCollectionId,
  depth,
  expandedIds,
  collection,
  onCreateCollection,
  onRenameCollection,
  onSelectCollection,
  onToggle,
}: BranchProps) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: collection.id, type: "collection" },
    id: collectionDroppableId(collection.id),
  });
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const expanded = expandedIds.has(collection.id);
  const hasChildren = collection.children.length > 0;

  if (renaming) {
    return (
      <CollectionForm
        depth={depth}
        initial={collection.title}
        label={`Rename collection ${titleOf(collection.title)}`}
        onCancel={() => {
          setRenaming(false);
        }}
        onCommit={(title) => {
          setRenaming(false);
          onRenameCollection(collection.id, title);
        }}
      />
    );
  }
  const childNodes = expanded
    ? collection.children.map((child) => (
        <CollectionBranch
          activeCollectionId={activeCollectionId}
          depth={depth + 1}
          expandedIds={expandedIds}
          collection={child}
          key={child.id}
          onCreateCollection={onCreateCollection}
          onRenameCollection={onRenameCollection}
          onSelectCollection={onSelectCollection}
          onToggle={onToggle}
        />
      ))
    : [];
  return (
    <>
      {creating ? (
        <CollectionForm
          depth={depth + 1}
          label={`New collection inside ${titleOf(collection.title)}`}
          onCancel={() => {
            setCreating(false);
          }}
          onCommit={(title) => {
            setCreating(false);
            onCreateCollection(collection.id, title);
          }}
        />
      ) : null}
      <div ref={setNodeRef}>
        <CollectionRow
          active={activeCollectionId === collection.id}
          count={collection.count}
          depth={depth}
          dropping={isOver}
          expanded={expanded}
          hasChildren={hasChildren}
          onCreateChild={() => {
            setCreating(true);
          }}
          onRename={() => {
            setRenaming(true);
          }}
          onSelect={() => {
            onSelectCollection(collection.id);
          }}
          onToggle={() => {
            onToggle(collection.id);
          }}
          toneColor={toneColorOf(collection.id)}
          title={titleOf(collection.title)}
        />
      </div>
      {childNodes}
    </>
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
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const toggle = (collectionId: string): void => {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (next.has(collectionId)) {
        next.delete(collectionId);
      } else {
        next.add(collectionId);
      }
      return next;
    });
  };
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
      {creating ? (
        <CollectionForm
          depth={0}
          label="New collection"
          onCancel={() => {
            setCreating(false);
          }}
          onCommit={(title) => {
            setCreating(false);
            onCreateCollection(null, title);
          }}
        />
      ) : null}
      <div className="flex flex-col gap-0.5">
        {collections.map((collection) => (
          <CollectionBranch
            activeCollectionId={activeCollectionId}
            depth={0}
            expandedIds={expandedIds}
            collection={collection}
            key={collection.id}
            onCreateCollection={onCreateCollection}
            onRenameCollection={onRenameCollection}
            onSelectCollection={onSelectCollection}
            onToggle={toggle}
          />
        ))}
        {collections.length === 0 ? (
          <p className="text-ink-faint px-2.5 py-1 text-[11px]">
            No collections yet.
          </p>
        ) : null}
      </div>
    </section>
  );
};
