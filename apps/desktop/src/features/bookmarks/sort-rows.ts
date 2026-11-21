// Client-side sort per the ui_prefs sortMode. Query order (createdAt desc)
// is the baseline; "added" keeps it. Manual ordering is retired with the
// fractional orderKey, so "manual" no longer exists.
import type { CardRow } from "./cards/bookmark-card";

export type SortMode = "added" | "title" | "url";

export const SORT_MODES: readonly SortMode[] = [
  "added",
  "title",
  "url",
] as const;

const domainOf = (row: CardRow): string => {
  try {
    return new URL(row.url ?? "").hostname.replace(/^www\./u, "");
  } catch {
    return row.title;
  }
};

/** Stable copy sorted per mode; "added" = createdAt desc (newest first). */
export const sortRows = (
  rows: readonly CardRow[],
  sortMode: SortMode
): CardRow[] => {
  if (rows.length === 0) {
    return [...rows];
  }
  if (sortMode === "added") {
    return rows.toSorted(
      (a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)
    );
  }
  if (sortMode === "title") {
    return rows.toSorted((a, b) => a.title.localeCompare(b.title));
  }
  if (sortMode === "url") {
    return rows.toSorted((a, b) => domainOf(a).localeCompare(domainOf(b)));
  }
  return [...rows];
};
