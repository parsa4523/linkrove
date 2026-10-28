// Sidebar folder tree, built client-side from the ordered flat bookmark rows.
export interface TreeNodeRow {
  readonly id: string;
  readonly kind: string;
  readonly orderKey: string;
  readonly parentId: string | null;
  readonly title: string;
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

interface FolderBranchProps {
  activeFolderId: string | null;
  depth: number;
  node: FolderNode;
  onSelect: (folderId: string | null) => void;
}

const FolderBranch = ({
  activeFolderId,
  depth,
  node,
  onSelect,
}: FolderBranchProps) => {
  const active = activeFolderId === node.id;
  return (
    <>
      <button
        className={`app-no-drag flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-sm ${
          active
            ? "bg-surface-muted text-ink font-medium"
            : "text-ink-soft hover:bg-surface-muted/60"
        }`}
        onClick={() => {
          onSelect(node.id);
        }}
        style={{ paddingLeft: `${String(depth * 14 + 8)}px` }}
        type="button"
      >
        <FolderGlyph className="size-3.5 shrink-0 opacity-70" />
        {node.title === "" ? "Untitled" : node.title}
      </button>
      {node.children.map((child) => (
        <FolderBranch
          activeFolderId={activeFolderId}
          depth={depth + 1}
          key={child.id}
          node={child}
          onSelect={onSelect}
        />
      ))}
    </>
  );
};

interface FolderTreeProps {
  activeFolderId: string | null;
  nodes: FolderNode[];
  onSelect: (folderId: string | null) => void;
}

export const FolderTree = ({
  activeFolderId,
  nodes,
  onSelect,
}: FolderTreeProps) => {
  const allActive = activeFolderId === null;
  return (
    <nav aria-label="Folders" className="flex flex-col gap-0.5">
      <button
        className={`app-no-drag flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${
          allActive
            ? "bg-surface-muted text-ink font-medium"
            : "text-ink-soft hover:bg-surface-muted/60"
        }`}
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
      {nodes.map((node) => (
        <FolderBranch
          activeFolderId={activeFolderId}
          depth={1}
          key={node.id}
          node={node}
          onSelect={onSelect}
        />
      ))}
    </nav>
  );
};
