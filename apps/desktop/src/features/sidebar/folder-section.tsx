// FolderSection: the sidebar's FOLDERS tree — droppable rows (dnd-kit),
// expand/collapse, inline create (root + per-row child) and rename. Counts
// and tone colors are computed by App.
import { useDroppable } from "@dnd-kit/core";
import { useState } from "react";

import { folderDroppableId } from "../bookmarks/dnd-context";
import { FolderForm } from "./folder-form";
import { toneColorOf } from "./folder-palette";
import { FolderRow } from "./folder-row";
import { SectionLabel } from "./section-label";

export interface SidebarFolder {
  readonly children: SidebarFolder[];
  readonly count: number;
  readonly id: string;
  readonly title: string;
}

interface FolderSectionProps {
  readonly activeFolderId: string | null;
  readonly folders: SidebarFolder[];
  readonly onCreateFolder: (parentId: string | null, title: string) => void;
  readonly onRenameFolder: (folderId: string, title: string) => void;
  readonly onSelectFolder: (folderId: string | null) => void;
}

const titleOf = (title: string): string => (title === "" ? "Untitled" : title);

interface BranchProps {
  readonly activeFolderId: string | null;
  readonly depth: number;
  readonly expandedIds: ReadonlySet<string>;
  readonly folder: SidebarFolder;
  readonly onCreateFolder: (parentId: string | null, title: string) => void;
  readonly onRenameFolder: (folderId: string, title: string) => void;
  readonly onSelectFolder: (folderId: string | null) => void;
  readonly onToggle: (folderId: string) => void;
}

const FolderBranch = ({
  activeFolderId,
  depth,
  expandedIds,
  folder,
  onCreateFolder,
  onRenameFolder,
  onSelectFolder,
  onToggle,
}: BranchProps) => {
  const { isOver, setNodeRef } = useDroppable({
    data: { nodeId: folder.id, type: "folder" },
    id: folderDroppableId(folder.id),
  });
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const expanded = expandedIds.has(folder.id);
  const hasChildren = folder.children.length > 0;

  if (renaming) {
    return (
      <FolderForm
        depth={depth}
        initial={folder.title}
        label={`Rename folder ${titleOf(folder.title)}`}
        onCancel={() => {
          setRenaming(false);
        }}
        onCommit={(title) => {
          setRenaming(false);
          onRenameFolder(folder.id, title);
        }}
      />
    );
  }
  const childNodes = expanded
    ? folder.children.map((child) => (
        <FolderBranch
          activeFolderId={activeFolderId}
          depth={depth + 1}
          expandedIds={expandedIds}
          folder={child}
          key={child.id}
          onCreateFolder={onCreateFolder}
          onRenameFolder={onRenameFolder}
          onSelectFolder={onSelectFolder}
          onToggle={onToggle}
        />
      ))
    : [];
  return (
    <>
      {creating ? (
        <FolderForm
          depth={depth + 1}
          label={`New folder inside ${titleOf(folder.title)}`}
          onCancel={() => {
            setCreating(false);
          }}
          onCommit={(title) => {
            setCreating(false);
            onCreateFolder(folder.id, title);
          }}
        />
      ) : null}
      <div ref={setNodeRef}>
        <FolderRow
          active={activeFolderId === folder.id}
          count={folder.count}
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
            onSelectFolder(folder.id);
          }}
          onToggle={() => {
            onToggle(folder.id);
          }}
          toneColor={toneColorOf(folder.id)}
          title={titleOf(folder.title)}
        />
      </div>
      {childNodes}
    </>
  );
};

export const FolderSection = ({
  activeFolderId,
  folders,
  onCreateFolder,
  onRenameFolder,
  onSelectFolder,
}: FolderSectionProps) => {
  const [creating, setCreating] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const toggle = (folderId: string): void => {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  };
  return (
    <section aria-label="Folders">
      <div className="flex items-center justify-between pr-1.5">
        <SectionLabel>Folders</SectionLabel>
        <button
          aria-label="New folder"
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
        <FolderForm
          depth={0}
          label="New folder"
          onCancel={() => {
            setCreating(false);
          }}
          onCommit={(title) => {
            setCreating(false);
            onCreateFolder(null, title);
          }}
        />
      ) : null}
      <div className="flex flex-col gap-0.5">
        {folders.map((folder) => (
          <FolderBranch
            activeFolderId={activeFolderId}
            depth={0}
            expandedIds={expandedIds}
            folder={folder}
            key={folder.id}
            onCreateFolder={onCreateFolder}
            onRenameFolder={onRenameFolder}
            onSelectFolder={onSelectFolder}
            onToggle={toggle}
          />
        ))}
        {folders.length === 0 ? (
          <p className="text-ink-faint px-2.5 py-1 text-[11px]">
            No folders yet.
          </p>
        ) : null}
      </div>
    </section>
  );
};
