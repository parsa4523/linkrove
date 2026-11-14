// Folder tree model shared by the move-to dialog (pure, no React).
export interface TreeNodeRow {
  readonly id: string;
  readonly kind: string;
  readonly parentId: string | null;
  readonly title: string;
}

export interface FolderNode {
  readonly children: FolderNode[];
  readonly id: string;
  readonly title: string;
}

export const buildFolderTree = (rows: readonly TreeNodeRow[]): FolderNode[] => {
  const byParent = new Map<string, TreeNodeRow[]>();
  for (const row of rows) {
    if (row.kind !== "folder") {
      continue;
    }
    const key = row.parentId ?? "";
    const children = byParent.get(key) ?? [];
    children.push(row);
    byParent.set(key, children);
  }
  const attach = (parentId: string | null): FolderNode[] =>
    (byParent.get(parentId ?? "") ?? []).map((row) => ({
      children: attach(row.id),
      id: row.id,
      title: row.title,
    }));
  return attach(null);
};
