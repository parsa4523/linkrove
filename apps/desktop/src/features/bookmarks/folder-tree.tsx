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
        className={`rounded px-2 py-1 text-left text-sm ${
          active
            ? "bg-neutral-800 text-neutral-100"
            : "text-neutral-400 hover:bg-neutral-900"
        }`}
        onClick={() => onSelect(node.id)}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        type="button"
      >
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
        className={`rounded px-2 py-1 text-left text-sm ${
          allActive
            ? "bg-neutral-800 text-neutral-100"
            : "text-neutral-400 hover:bg-neutral-900"
        }`}
        onClick={() => onSelect(null)}
        type="button"
      >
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
