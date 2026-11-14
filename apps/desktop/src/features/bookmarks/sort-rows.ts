// Client-side sort per the ui_prefs sortMode (query order = manual orderKey).
import type { CardRow } from "./cards/bookmark-card";

export type SortMode = "manual" | "recently-added" | "title" | "url";

const domainOf = (row: CardRow): string => {
  try {
    return new URL(row.url ?? "").hostname.replace(/^www\./u, "");
  } catch {
    return row.title;
  }
};

/** Stable copy sorted per mode; manual = query order (orderKey). */
export const sortRows = (
  rows: readonly CardRow[],
  sortMode: SortMode
): CardRow[] => {
  if (rows.length === 0) {
    return [...rows];
  }
  if (sortMode === "recently-added") {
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
