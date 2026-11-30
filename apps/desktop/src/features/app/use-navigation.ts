// Navigation hook: the view-switching callbacks (collection, tag, library
// view, palette reveal, crumb navigation) — every transition resets the
// view-local state (selection, filter) in one place.
import { useCallback } from "react";

import type { PaletteEntry } from "../command/palette-model";
import type { LibraryView } from "../sidebar/library-section";

export interface NavigationArgs {
  readonly allBookmarkRows: readonly {
    readonly id: string;
    readonly parentId: string | null;
  }[];
  readonly clearSelection: () => void;
  readonly liveCollectionIds: ReadonlySet<string>;
  readonly onOpenEdit: (nodeId: string) => void;
  readonly setActiveTagId: (tagId: string | null) => void;
  readonly setCurrentCollectionId: (id: string | null) => void;
  readonly setFilterTerm: (term: string) => void;
  readonly setLibraryView: (view: LibraryView) => void;
  readonly setMainView: (view: "bookmarks" | "settings") => void;
}

export interface Navigation {
  readonly revealBookmark: (entry: PaletteEntry) => void;
  readonly selectCollection: (collectionId: string | null) => void;
  readonly selectTag: (tagId: string | null) => void;
  readonly selectView: (view: LibraryView) => void;
}

const goToBookmarks = (args: NavigationArgs): void => {
  args.setMainView("bookmarks");
};

export const useNavigation = (args: NavigationArgs): Navigation => {
  const {
    allBookmarkRows,
    clearSelection,
    liveCollectionIds,
    onOpenEdit,
    setActiveTagId,
    setCurrentCollectionId,
    setFilterTerm,
    setLibraryView,
    setMainView,
  } = args;

  const resetViewState = useCallback((): void => {
    clearSelection();
    setFilterTerm("");
  }, [clearSelection, setFilterTerm]);

  // Palette ⌘↵ reveal: navigate to the bookmark's containing collection (or
  // All bookmarks when unfiled) and open its edit sheet. The palette closes
  // itself on select.
  const revealBookmark = useCallback(
    (entry: PaletteEntry): void => {
      const row = allBookmarkRows.find(
        (candidate) => candidate.id === entry.id
      );
      const parentId = row?.parentId ?? null;
      setCurrentCollectionId(
        parentId !== null && liveCollectionIds.has(parentId) ? parentId : null
      );
      setLibraryView("all");
      setActiveTagId(null);
      setMainView("bookmarks");
      resetViewState();
      onOpenEdit(entry.id);
    },
    [
      allBookmarkRows,
      liveCollectionIds,
      onOpenEdit,
      resetViewState,
      setActiveTagId,
      setCurrentCollectionId,
      setLibraryView,
      setMainView,
    ]
  );

  const selectCollection = useCallback(
    (collectionId: string | null): void => {
      setCurrentCollectionId(collectionId);
      setLibraryView("all");
      goToBookmarks(args);
      resetViewState();
    },
    [args, resetViewState, setCurrentCollectionId, setLibraryView]
  );

  const selectTag = useCallback(
    (tagId: string | null): void => {
      setActiveTagId(tagId);
      setLibraryView("all");
      setMainView("bookmarks");
      clearSelection();
    },
    [clearSelection, setActiveTagId, setLibraryView, setMainView]
  );

  const selectView = useCallback(
    (view: LibraryView): void => {
      setLibraryView(view);
      setActiveTagId(null);
      setCurrentCollectionId(null);
      setMainView("bookmarks");
      resetViewState();
    },
    [
      resetViewState,
      setActiveTagId,
      setCurrentCollectionId,
      setLibraryView,
      setMainView,
    ]
  );

  return {
    revealBookmark,
    selectCollection,
    selectTag,
    selectView,
  };
};
