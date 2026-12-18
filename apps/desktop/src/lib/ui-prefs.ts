// ui_prefs: read the single prefs row (plain strings in SQLite), narrow to
// the UI unions at this one edge, and write whole-row upserts.
import { UiPrefRowId } from "@linkrove/schema/ids";
import { uiPrefUpsert } from "@linkrove/schema/writes";

import { applyLibraryWrites } from "../evolu/apply";
import type { AppEvolu } from "../evolu/store";
import type { SortMode } from "../features/bookmarks/sort-rows";
import type { ThemeSetting } from "../features/theme/use-theme";

/** The raw _uiPref row shape (all columns nullable, per the Evolu contract). */
interface RawPrefsRow {
  readonly gridDensity?: string | null;
  readonly showTrashed: number | null;
  readonly sortMode: string | null;
  readonly theme: string | null;
  readonly viewMode: string | null;
}

export type GridDensity = "compact" | "dynamic";

export interface UiPrefs {
  readonly gridDensity: GridDensity;
  readonly sortMode: SortMode;
  readonly theme: ThemeSetting;
  readonly viewMode: "grid" | "list";
}

const narrowGridDensity = (value: string): GridDensity =>
  value === "compact" ? "compact" : "dynamic";

const narrowSortMode = (value: string): SortMode =>
  value === "title" || value === "url" ? value : "added";

const narrowTheme = (value: string): ThemeSetting =>
  value === "dark" || value === "light" ? value : "system";

const narrowViewMode = (value: string): "grid" | "list" =>
  value === "list" ? "list" : "grid";

/** The row before any write (fresh start), and unknown stored values. */
export const prefsOf = (row: RawPrefsRow | undefined): UiPrefs => ({
  gridDensity:
    row === undefined ? "dynamic" : narrowGridDensity(row.gridDensity ?? ""),
  sortMode: row === undefined ? "added" : narrowSortMode(row.sortMode ?? ""),
  theme: row === undefined ? "system" : narrowTheme(row.theme ?? ""),
  viewMode: row === undefined ? "grid" : narrowViewMode(row.viewMode ?? ""),
});

/** Whole-row upsert merged from the narrowed current prefs. */
export const writePrefs = (
  evolu: AppEvolu,
  current: UiPrefs,
  patch: Partial<UiPrefs>
): void => {
  const next = { ...current, ...patch };
  applyLibraryWrites(evolu, [
    uiPrefUpsert(UiPrefRowId, {
      gridDensity: next.gridDensity,
      showTrashed: false,
      sortMode: next.sortMode,
      theme: next.theme,
      viewMode: next.viewMode,
    }),
  ]);
};

const SKIP_ARCHIVE_CONFIRM_KEY = "linkrove.ui.skipArchiveConfirm";

export const readSkipArchiveConfirm = (): boolean => {
  try {
    return localStorage.getItem(SKIP_ARCHIVE_CONFIRM_KEY) === "1";
  } catch {
    return false;
  }
};

export const writeSkipArchiveConfirm = (skip: boolean): void => {
  try {
    if (skip) {
      localStorage.setItem(SKIP_ARCHIVE_CONFIRM_KEY, "1");
    } else {
      localStorage.removeItem(SKIP_ARCHIVE_CONFIRM_KEY);
    }
  } catch {
    // Persistence is best-effort.
  }
};
