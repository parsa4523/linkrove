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
  readonly cardSize?: string | null;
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
  readonly cardSize?: string | null;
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
  ...(row.cardSize === undefined ? {} : { cardSize: row.cardSize }),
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

const EMPTY_TAG_IDS: ReadonlySet<string> = new Set();
const UNIT_SEPARATOR = String.fromCodePoint(31);

export interface BookmarkTagIndex {
  readonly bookmarkIdsByTag: ReadonlyMap<string, ReadonlySet<string>>;
  readonly tagNamesByBookmark: ReadonlyMap<string, readonly string[]>;
  readonly tagStringsByBookmark: ReadonlyMap<string, string>;
}

/** Builds tag lookup maps once from subscribed tag and usage rows so view
 * switching and palette filtering stay synchronous with zero Suspense. */
export const buildBookmarkTagIndex = (
  tagRows: readonly {
    readonly name: string | null;
    readonly tagId: string;
  }[],
  usageRows: readonly {
    readonly bookmarkId: string | null;
    readonly tagId: string | null;
  }[]
): BookmarkTagIndex => {
  const tagNameById = new Map<string, string>();
  for (const tag of tagRows) {
    if (tag.name !== null && tag.name !== "") {
      tagNameById.set(tag.tagId, tag.name);
    }
  }
  const tagNamesByBookmark = new Map<string, string[]>();
  const bookmarkIdsByTag = new Map<string, Set<string>>();
  for (const usage of usageRows) {
    if (usage.bookmarkId === null || usage.tagId === null) {
      continue;
    }
    const tagName = tagNameById.get(usage.tagId);
    if (tagName === undefined) {
      continue;
    }
    const names = tagNamesByBookmark.get(usage.bookmarkId);
    if (names === undefined) {
      tagNamesByBookmark.set(usage.bookmarkId, [tagName]);
    } else {
      names.push(tagName);
    }
    const ids = bookmarkIdsByTag.get(usage.tagId);
    if (ids === undefined) {
      bookmarkIdsByTag.set(usage.tagId, new Set([usage.bookmarkId]));
    } else {
      ids.add(usage.bookmarkId);
    }
  }
  const tagStringsByBookmark = new Map<string, string>();
  for (const [bookmarkId, names] of tagNamesByBookmark) {
    tagStringsByBookmark.set(bookmarkId, names.join(UNIT_SEPARATOR));
  }
  return {
    bookmarkIdsByTag,
    tagNamesByBookmark,
    tagStringsByBookmark,
  };
};

export interface ViewRowsArgs {
  readonly activeTagId: string | null;
  readonly allBookmarkRows: readonly SimpleBookmarkRow[];
  readonly bookmarkIdsByTag: ReadonlyMap<string, ReadonlySet<string>>;
  readonly currentCollectionId: string | null;
  readonly libraryView: LibraryView;
  readonly liveBookmarks: readonly SimpleBookmarkRow[];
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
    return args.liveBookmarks
      .filter((row) => (row.favoritedAt ?? null) !== null)
      .map(toCardRow);
  }
  if (args.libraryView === "unsorted") {
    return args.liveBookmarks
      .filter((row) => row.parentId === null)
      .map(toCardRow);
  }
  if (args.activeTagId !== null) {
    const ids = args.bookmarkIdsByTag.get(args.activeTagId) ?? EMPTY_TAG_IDS;
    return args.liveBookmarks.filter((row) => ids.has(row.id)).map(toCardRow);
  }
  if (args.currentCollectionId !== null) {
    return args.liveBookmarks
      .filter((row) => row.parentId === args.currentCollectionId)
      .map(toCardRow);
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

export interface CrumbRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
}

/** Breadcrumb path (root → current collection) for the toolbar. Pure; a
 * cycle or missing row truncates the path at the deepest resolvable id. */
export const crumbsOf = (
  collectionId: string | null,
  rows: readonly CrumbRow[]
): readonly { id: string | null; title: string }[] => {
  if (collectionId === null) {
    return [];
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  const chain: { id: string | null; title: string }[] = [];
  const seen = new Set<string>();
  let cursor: string | null = collectionId;
  while (cursor !== null && !seen.has(cursor)) {
    const row = byId.get(cursor);
    if (row === undefined) {
      break;
    }
    seen.add(cursor);
    chain.push({ id: row.id, title: row.title });
    cursor = row.parentId;
  }
  return chain.toReversed();
};

/** Case-insensitive substring filter over title/url/tag names for the
 * toolbar type-to-filter. Empty term returns the rows unchanged. */
export const filterRowsByTerm = (
  rows: readonly CardRow[],
  term: string
): readonly CardRow[] => {
  const needle = term.trim().toLowerCase();
  if (needle === "") {
    return rows;
  }
  return rows.filter((row) => {
    if (row.title.toLowerCase().includes(needle)) {
      return true;
    }
    const url = row.url ?? "";
    if (url.toLowerCase().includes(needle)) {
      return true;
    }
    const tags = row.tagNames ?? "";
    return tags.toLowerCase().includes(needle);
  });
};

/** Direct child collections of a collection (id-keyed), with live counts of
 * their child bookmarks+collections — drives the subcollection strip. */
export const childCollectionsOf = (
  collectionId: string | null,
  collections: readonly CrumbRow[],
  childCountById: ReadonlyMap<string, number>
): readonly { count: number; id: string; title: string }[] =>
  collections
    .filter((row) => row.parentId === collectionId)
    .map((row) => ({
      count: childCountById.get(row.id) ?? 0,
      id: row.id,
      title: row.title === "" ? "Untitled" : row.title,
    }));
