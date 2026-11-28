// Pure view-row derivation for the library wall/list: one function per
// cascade the App component renders from. No React, no Evolu — inputs in,
// outputs out.
import type { CardRow } from "../bookmarks/cards/bookmark-card";
import type { LibraryView } from "../sidebar/library-section";

interface AllBookmarkRow {
  readonly deletedAt: string | null;
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string | null;
  readonly url: string | null;
}

type SimpleBookmarkRow = AllBookmarkRow & {
  readonly aspect: string | null;
  readonly coverHeight?: number | null;
  readonly coverWidth?: number | null;
  readonly createdAt: string | null;
  readonly favoritedAt?: string | null;
  readonly lastSeenAt: string | null;
  readonly tagNames?: string | null;
};

/** Narrows a bookmark row to the wall/list CardRow (Dates at the edge). */
export const toCardRow = (row: {
  readonly aspect: string | null;
  readonly coverHeight?: number | null;
  readonly coverWidth?: number | null;
  readonly createdAt: string | null;
  readonly deletedAt: string | null;
  readonly favoritedAt?: string | null;
  readonly id: string;
  readonly lastSeenAt: string | null;
  readonly parentId: string | null;
  readonly tagNames?: string | null;
  readonly title: string | null;
  readonly url: string | null;
}): CardRow => ({
  aspect: row.aspect,
  ...(row.coverHeight === undefined || row.coverHeight === null
    ? {}
    : { coverHeight: row.coverHeight }),
  ...(row.coverWidth === undefined || row.coverWidth === null
    ? {}
    : { coverWidth: row.coverWidth }),
  createdAt: row.createdAt === null ? null : new Date(row.createdAt),
  deletedAt: row.deletedAt === null ? null : new Date(row.deletedAt),
  favoritedAt:
    row.favoritedAt === undefined || row.favoritedAt === null
      ? null
      : new Date(row.favoritedAt),
  id: row.id,
  kind: "bookmark",
  lastSeenAt: row.lastSeenAt === null ? null : new Date(row.lastSeenAt),
  parentId: row.parentId,
  ...(row.tagNames === undefined || row.tagNames === null
    ? {}
    : { tagNames: row.tagNames }),
  title: row.title ?? "",
  url: row.url ?? "",
});

export interface ViewRowsArgs {
  readonly activeTagId: string | null;
  readonly allBookmarkRows: readonly SimpleBookmarkRow[];
  readonly collectionRows: readonly SimpleBookmarkRow[];
  readonly currentCollectionId: string | null;
  readonly favoriteRows: readonly SimpleBookmarkRow[];
  readonly libraryView: LibraryView;
  readonly liveBookmarks: readonly SimpleBookmarkRow[];
  readonly tagFlatRows: readonly SimpleBookmarkRow[];
  readonly unsortedRows: readonly SimpleBookmarkRow[];
}

// View row selection: archive = trashed everywhere; favorites = flat;
// unsorted = parentId-null; tag = flat tag filter; collection = children;
// all = every live bookmark.
export const selectViewRows = (args: ViewRowsArgs): CardRow[] => {
  if (args.libraryView === "archive") {
    return args.allBookmarkRows
      .filter((row) => row.deletedAt !== null)
      .map(toCardRow);
  }
  if (args.libraryView === "favorites") {
    return args.favoriteRows.map(toCardRow);
  }
  if (args.libraryView === "unsorted") {
    return args.unsortedRows.map(toCardRow);
  }
  if (args.activeTagId !== null) {
    return args.tagFlatRows.map(toCardRow);
  }
  if (args.currentCollectionId !== null) {
    return args.collectionRows.map(toCardRow);
  }
  return args.liveBookmarks.map(toCardRow);
};

export interface ViewTitleArgs {
  readonly collectionNameOf: (collectionId: string) => string;
  readonly currentCollectionId: string | null;
  readonly libraryView: LibraryView;
}

export const viewTitleOf = (args: ViewTitleArgs): string => {
  if (args.libraryView === "archive") {
    return "Archived";
  }
  if (args.libraryView === "favorites") {
    return "Favorites";
  }
  if (args.libraryView === "unsorted") {
    return "Unsorted";
  }
  if (args.currentCollectionId !== null) {
    return args.collectionNameOf(args.currentCollectionId);
  }
  return "All bookmarks";
};
