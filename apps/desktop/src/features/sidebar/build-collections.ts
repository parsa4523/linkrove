// buildCollections: pure derivation of the sidebar's collection tree from
// merged bookmark + collection rows. Trashed collections are excluded —
// the sidebar mirrors the Library, not the archive — but a trashed parent
// still hides live descendants, matching trashNode's subtree semantics.
export interface CollectionTreeRow {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly kind: "bookmark" | "collection";
  readonly parentId: string | null;
  readonly title: string;
}

export interface SidebarCollection {
  readonly children: SidebarCollection[];
  readonly count: number;
  readonly id: string;
  readonly title: string;
}

export const buildCollections = (
  rows: readonly CollectionTreeRow[]
): SidebarCollection[] => {
  const byParent = new Map<string, CollectionTreeRow[]>();
  for (const row of rows) {
    if (row.kind !== "collection" || row.deletedAt !== null) {
      continue;
    }
    const key = row.parentId ?? "";
    const list = byParent.get(key) ?? [];
    list.push(row);
    byParent.set(key, list);
  }
  const liveRowById = new Map(
    rows
      .filter((row) => row.deletedAt === null)
      .map((row) => [row.id, row] as const)
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== "bookmark" || row.deletedAt !== null) {
      continue;
    }
    let cursor = row.parentId;
    while (cursor !== null) {
      counts.set(cursor, (counts.get(cursor) ?? 0) + 1);
      cursor = liveRowById.get(cursor)?.parentId ?? null;
    }
  }
  const attach = (parentId: string | null): SidebarCollection[] =>
    (byParent.get(parentId ?? "") ?? []).map((row) => ({
      children: attach(row.id),
      count: counts.get(row.id) ?? 0,
      id: row.id,
      title: row.title,
    }));
  return attach(null);
};
