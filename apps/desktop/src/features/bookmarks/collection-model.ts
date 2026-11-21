// Collection tree model shared by the sheet's collection picker (pure, no
// React). Input rows are live collection rows (the picker shows no bookmarks).
export interface TreeNodeRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string | null;
}

export interface CollectionNode {
  readonly children: CollectionNode[];
  readonly id: string;
  readonly title: string;
}

export const buildCollectionTree = (
  rows: readonly TreeNodeRow[]
): CollectionNode[] => {
  const byParent = new Map<string, TreeNodeRow[]>();
  for (const row of rows) {
    const key = row.parentId ?? "";
    const children = byParent.get(key) ?? [];
    children.push(row);
    byParent.set(key, children);
  }
  const attach = (parentId: string | null): CollectionNode[] =>
    (byParent.get(parentId ?? "") ?? []).map((row) => ({
      children: attach(row.id),
      id: row.id,
      title: row.title ?? "",
    }));
  return attach(null);
};
