// View derivation hook: rows → sort → filter, live collection rows, the
// crumb path, child counts and the subcollection strip data — all the pure
// memo derivations the App shell needs, lifted out of the component body.
import { useMemo } from "react";

import type { CardRow } from "../bookmarks/cards/save-card";
import type { SortMode } from "../bookmarks/sort-rows";
import { sortRows } from "../bookmarks/sort-rows";
import { childCollectionsOf, crumbsOf, filterRowsByTerm } from "./view-rows";

interface CrumbRow {
  readonly id: string | null;
  readonly title: string;
}

interface CollectionLite {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
}

interface BookmarkLite {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string | null;
}

export interface ViewDerivationArgs {
  readonly activeTagId: string | null;
  readonly allCollectionRows: readonly {
    readonly deletedAt: string | null;
    readonly id: string;
    readonly name: string | null;
    readonly parentId: string | null;
  }[];
  readonly filterTerm: string;
  readonly currentCollectionId: string | null;
  readonly inBookmarksView: boolean;
  readonly libraryView: "all" | "favorites" | "unsorted" | "archive";
  readonly liveBookmarks: readonly BookmarkLite[];
  readonly rawRows: readonly CardRow[];
  readonly sortMode: SortMode;
}

export interface ViewDerivation {
  readonly childCountById: ReadonlyMap<string, number>;
  readonly crumbs: readonly CrumbRow[];
  readonly inCollectionTree: boolean;
  readonly liveCollectionRows: readonly CollectionLite[];
  readonly rows: readonly CardRow[];
  readonly showOnboarding: boolean;
  readonly showStrip: boolean;
  readonly subcollections: readonly {
    count: number;
    id: string;
    title: string;
  }[];
}

export const useViewDerivation = (args: ViewDerivationArgs): ViewDerivation => {
  const {
    activeTagId,
    allCollectionRows,
    currentCollectionId,
    filterTerm,
    inBookmarksView,
    libraryView,
    liveBookmarks,
    rawRows,
    sortMode,
  } = args;

  const rows = useMemo(
    () => filterRowsByTerm(sortRows(rawRows, sortMode), filterTerm),
    [rawRows, sortMode, filterTerm]
  );

  const liveCollectionRows = useMemo(
    () =>
      allCollectionRows
        .filter((row) => row.deletedAt === null)
        .map((row) => ({
          id: row.id,
          parentId: row.parentId,
          title: row.name ?? "",
        })),
    [allCollectionRows]
  );

  const inCollectionTree =
    libraryView === "all" &&
    currentCollectionId !== null &&
    activeTagId === null;

  const crumbs = useMemo(
    () =>
      inCollectionTree
        ? [
            { id: null, title: "Library" },
            ...crumbsOf(currentCollectionId, liveCollectionRows),
          ]
        : [],
    [currentCollectionId, inCollectionTree, liveCollectionRows]
  );

  const childCountById = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of liveBookmarks) {
      const parent = row.parentId;
      if (parent !== null) {
        map.set(parent, (map.get(parent) ?? 0) + 1);
      }
    }
    for (const row of liveCollectionRows) {
      const parent = row.parentId;
      if (parent !== null) {
        map.set(parent, (map.get(parent) ?? 0) + 1);
      }
    }
    return map;
  }, [liveCollectionRows, liveBookmarks]);

  const subcollections = useMemo(
    () =>
      childCollectionsOf(
        currentCollectionId,
        liveCollectionRows,
        childCountById
      ),
    [childCountById, currentCollectionId, liveCollectionRows]
  );

  const showStrip =
    inCollectionTree && filterTerm === "" && subcollections.length > 0;
  const showOnboarding =
    inBookmarksView &&
    libraryView === "all" &&
    currentCollectionId === null &&
    activeTagId === null &&
    liveBookmarks.length === 0 &&
    filterTerm.trim() === "";

  return {
    childCountById,
    crumbs,
    inCollectionTree,
    liveCollectionRows,
    rows,
    showOnboarding,
    showStrip,
    subcollections,
  };
};
