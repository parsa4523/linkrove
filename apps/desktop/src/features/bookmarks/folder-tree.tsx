// Sidebar folder tree: rows with inline create (header +) and rename (hover
// pencil); rows and the root are pointer-only drop targets for cards dragged
// out of the grid (dnd-kit useDroppable; keyboard moves go through
// MoveToDialog). Selection and commits happen in App (tag-section ownership
// pattern); this component owns only its inline-editor state.
import { useDroppable } from "@dnd-kit/core";
import { useState } from "react";

import { folderDroppableId, ROOT_DROPPABLE_ID } from "./dnd-context";

export interface TreeNodeRow {
  id: string;
  kind: string;
  orderKey: string;
  parentId: string | null;
  title: string;
}

export interface FolderNode {
  children: FolderNode[];
  id: string;
  title: string;
}

const FolderGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    viewBox="0 0 24 24"
  >
    <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z" />
  </svg>
);

const PencilGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path d="m16.5 4.5 3 3M4 20l.9-3.6L15.6 5.7a1.5 1.5 0 0 1 2.12 0l.58.58a1.5 1.5 0 0 1 0 2.12L7.6 19.1 4 20Z" />
  </svg>
);

const PlusGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const buildFolderTree = (rows: readonly TreeNodeRow[]): FolderNode[] => {
  const byParent = new Map<string, FolderNode[]>();
  for (const row of rows) {
    if (row.kind !== "folder") {
      continue;
    }
    const key = row.parentId ?? "";
    const children = byParent.get(key) ?? [];
    children.push({ children: [], id: row.id, title: row.title });
    byParent.set(key, children);
  }
  const attach = (parentId: string | null): FolderNode[] =>
    (byParent.get(parentId ?? "") ?? []).map((node) => ({
      ...node,
      children: attach(node.id),
    }));
  return attach(null);
};

const ROW_CLASS =
  "app-no-drag flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-sm";

const folderTitleOf = (title: string): string =>
  title === "" ? "Untitled" : title;

/** dnd-kit drop target for one tree row (isOver drives the highlight — no
 * more per-row dragleave flicker). */
const useDropTarget = (
  folderId: string | null
): {
  readonly dropping: boolean;
  readonly ref: (node: HTMLElement | null) => void;
} => {
  const { isOver, setNodeRef } = useDroppable({
    data: {
      nodeId: folderId ?? "",
      type: folderId === null ? "root" : "folder",
    },
    id: folderId === null ? ROOT_DROPPABLE_ID : folderDroppableId(folderId),
  });
  return { dropping: isOver, ref: setNodeRef };
};
interface FolderBranchProps {
  activeFolderId: string | null;
  depth: number;
  node: FolderNode;
  onRename: (folderId: string, title: string) => void;
  onSelect: (folderId: string | null) => void;
}

const FolderBranch = ({
  activeFolderId,
  depth,
  node,
  onRename,
  onSelect,
}: FolderBranchProps) => {
  const active = activeFolderId === node.id;
  const { dropping, ref } = useDropTarget(node.id);
  const [draft, setDraft] = useState("");
  const [renaming, setRenaming] = useState(false);

  if (renaming) {
    return (
      <form
        className="py-0.5"
        style={{ paddingLeft: `${String(depth * 14 + 8)}px` }}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = draft.trim();
          if (trimmed !== "") {
            onRename(node.id, trimmed);
          }
          setRenaming(false);
        }}
      >
        <input
          aria-label={`Rename folder ${folderTitleOf(node.title)}`}
          autoFocus
          className="border-line bg-canvas text-ink w-full rounded-lg border px-2 py-1 text-sm outline-none focus:border-neutral-400"
          onBlur={() => {
            setRenaming(false);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setRenaming(false);
            }
          }}
          value={draft}
        />
      </form>
    );
  }

  return (
    <>
      <div
        className={`group relative${dropping ? " bg-surface-muted rounded-lg ring-2 ring-teal-400" : ""}`}
        ref={ref}
      >
        <button
          className={`${ROW_CLASS} ${active ? "bg-surface-muted text-ink font-medium" : "text-ink-soft hover:bg-surface-muted/60"} group-hover:pr-10`}
          onClick={() => {
            onSelect(node.id);
          }}
          style={{ paddingLeft: `${String(depth * 14 + 8)}px` }}
          type="button"
        >
          <FolderGlyph className="size-3.5 shrink-0 opacity-70" />
          <span className="min-w-0 truncate">{folderTitleOf(node.title)}</span>
        </button>
        <span className="absolute inset-y-0 right-1 hidden items-center group-hover:flex">
          <button
            aria-label={`Rename folder ${folderTitleOf(node.title)}`}
            className="text-ink-faint hover:text-ink rounded-md p-1"
            onClick={(event) => {
              event.stopPropagation();
              setDraft(node.title);
              setRenaming(true);
            }}
            type="button"
          >
            <PencilGlyph className="size-3" />
          </button>
        </span>
      </div>
      {node.children.map((child) => (
        <FolderBranch
          activeFolderId={activeFolderId}
          depth={depth + 1}
          key={child.id}
          node={child}
          onRename={onRename}
          onSelect={onSelect}
        />
      ))}
    </>
  );
};

interface FolderTreeProps {
  activeFolderId: string | null;
  nodes: FolderNode[];
  onCreateFolder: (title: string) => void;
  onRenameFolder: (folderId: string, title: string) => void;
  onSelect: (folderId: string | null) => void;
}

export const FolderTree = ({
  activeFolderId,
  nodes,
  onCreateFolder,
  onRenameFolder,
  onSelect,
}: FolderTreeProps) => {
  const rootDrop = useDropTarget(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");

  const commitCreate = (): void => {
    const trimmed = draft.trim();
    if (trimmed !== "") {
      onCreateFolder(trimmed);
    }
    setCreating(false);
  };

  return (
    <nav aria-label="Folders" className="flex flex-col gap-0.5">
      <div className="text-ink-faint group flex items-center justify-between px-2 pb-1">
        <p className="text-[11px] font-semibold tracking-wide uppercase">
          Folders
        </p>
        <button
          aria-label="New folder"
          className="hover:bg-surface-muted hover:text-ink rounded-md p-0.5"
          onClick={() => {
            setCreating(true);
            setDraft("");
          }}
          type="button"
        >
          <PlusGlyph className="size-3" />
        </button>
      </div>
      {creating ? (
        <form
          className="px-1 py-0.5"
          onSubmit={(event) => {
            event.preventDefault();
            commitCreate();
          }}
        >
          <input
            aria-label="New folder name"
            autoFocus
            className="border-line bg-canvas text-ink w-full rounded-lg border px-2 py-1 text-sm outline-none focus:border-neutral-400"
            onBlur={commitCreate}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setCreating(false);
              }
            }}
            placeholder="Folder name"
            value={draft}
          />
        </form>
      ) : null}
      <div
        className={`group relative${rootDrop.dropping ? " bg-surface-muted rounded-lg ring-2 ring-teal-400" : ""}`}
        ref={rootDrop.ref}
      >
        <button
          className={`${ROW_CLASS} px-2 ${activeFolderId === null ? "bg-surface-muted text-ink font-medium" : "text-ink-soft hover:bg-surface-muted/60"}`}
          onClick={() => {
            onSelect(null);
          }}
          type="button"
        >
          <svg
            aria-hidden
            className="size-3.5 shrink-0 opacity-70"
            fill="currentColor"
            viewBox="0 0 24 24"
          >
            <path d="M12 3 2.5 9.3V21h7v-6h5v6h7V9.3L12 3Z" />
          </svg>
          All bookmarks
        </button>
      </div>
      {nodes.map((node) => (
        <FolderBranch
          activeFolderId={activeFolderId}
          depth={1}
          key={node.id}
          node={node}
          onRename={onRenameFolder}
          onSelect={onSelect}
        />
      ))}
    </nav>
  );
};
