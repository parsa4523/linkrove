// Pure search, scope-filtering, and match-highlighting helpers for the ⌘K
// command palette. Keeping filtering synchronous over live library state avoids
// Evolu Suspense waterfalls and cmdk's fuzzy-ID/DOM-reordering conflicts.
import { displayDomain } from "../../lib/site-detect";

export type PaletteScope = "all" | "bookmarks" | "favorites" | "commands";

export interface PaletteScopeOption {
  readonly id: PaletteScope;
  readonly label: string;
}

export const PALETTE_SCOPES: readonly PaletteScopeOption[] = [
  { id: "all", label: "All" },
  { id: "bookmarks", label: "Bookmarks" },
  { id: "favorites", label: "Favorites" },
  { id: "commands", label: "Commands" },
];

export const PALETTE_MAX_BOOKMARKS = 50;

export interface PaletteBookmarkInput {
  readonly collectionName: string | null;
  readonly createdAt: string;
  readonly favorite: boolean;
  readonly id: string;
  readonly tags: readonly string[];
  readonly title: string;
  readonly url: string;
  readonly urlNormalized: string;
}

export interface PaletteEntry {
  readonly collectionName: string | null;
  readonly favorite: boolean;
  readonly host: string;
  readonly id: string;
  readonly tags: readonly string[];
  readonly title: string;
  readonly url: string;
}

export interface PaletteCommandSpec {
  readonly disabled?: boolean;
  readonly id: string;
  readonly keywords: readonly string[];
  readonly label: string;
  readonly shortcut: string;
}

export interface PaletteCounts {
  readonly all: number;
  readonly bookmarks: number;
  readonly commands: number;
  readonly favorites: number;
}

export interface FilteredPalette {
  readonly bookmarks: readonly PaletteEntry[];
  readonly commands: readonly PaletteCommandSpec[];
  readonly counts: PaletteCounts;
  readonly totalBookmarkMatches: number;
}

export interface TextSpan {
  readonly match: boolean;
  readonly text: string;
}

export const nextPaletteScope = (
  current: PaletteScope,
  step: 1 | -1 = 1
): PaletteScope => {
  const index = PALETTE_SCOPES.findIndex((item) => item.id === current);
  const currentIndex = index === -1 ? 0 : index;
  const nextIndex =
    (currentIndex + step + PALETTE_SCOPES.length) % PALETTE_SCOPES.length;
  return PALETTE_SCOPES[nextIndex]?.id ?? "all";
};

const matchesBookmark = (
  row: PaletteBookmarkInput,
  normalizedQuery: string
): boolean => {
  if (normalizedQuery === "") {
    return true;
  }
  if (normalizedQuery.startsWith("#")) {
    const tagTerm = normalizedQuery.slice(1).trim();
    if (tagTerm === "") {
      return row.tags.length > 0;
    }
    return row.tags.some((tag) => tag.toLowerCase().includes(tagTerm));
  }
  return (
    row.title.toLowerCase().includes(normalizedQuery) ||
    row.url.toLowerCase().includes(normalizedQuery) ||
    row.urlNormalized.toLowerCase().includes(normalizedQuery) ||
    (row.collectionName !== null &&
      row.collectionName.toLowerCase().includes(normalizedQuery)) ||
    row.tags.some((tag) => tag.toLowerCase().includes(normalizedQuery))
  );
};

const matchesCommand = (
  command: PaletteCommandSpec,
  normalizedQuery: string
): boolean => {
  if (normalizedQuery === "") {
    return true;
  }
  if (normalizedQuery.startsWith("#")) {
    return false;
  }
  return (
    command.label.toLowerCase().includes(normalizedQuery) ||
    command.keywords.some((keyword) =>
      keyword.toLowerCase().includes(normalizedQuery)
    )
  );
};

const toEntry = (row: PaletteBookmarkInput): PaletteEntry => ({
  collectionName: row.collectionName,
  favorite: row.favorite,
  host: displayDomain(row.url),
  id: row.id,
  tags: row.tags,
  title: row.title,
  url: row.url,
});

export const filterPalette = (args: {
  readonly bookmarks: readonly PaletteBookmarkInput[];
  readonly commands: readonly PaletteCommandSpec[];
  readonly limit?: number;
  readonly query: string;
  readonly scope: PaletteScope;
}): FilteredPalette => {
  const limit = args.limit ?? PALETTE_MAX_BOOKMARKS;
  const normalizedQuery = args.query.trim().toLowerCase();

  const matchingBookmarks = args.bookmarks
    .filter((row) => matchesBookmark(row, normalizedQuery))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

  const matchingCommands = args.commands.filter((command) =>
    matchesCommand(command, normalizedQuery)
  );

  const favoriteMatches = matchingBookmarks.filter((row) => row.favorite);
  const counts: PaletteCounts = {
    all: matchingBookmarks.length + matchingCommands.length,
    bookmarks: matchingBookmarks.length,
    commands: matchingCommands.length,
    favorites: favoriteMatches.length,
  };

  let scopedBookmarks: readonly PaletteBookmarkInput[];
  let scopedCommands: readonly PaletteCommandSpec[];

  if (args.scope === "bookmarks") {
    scopedBookmarks = matchingBookmarks;
    scopedCommands = [];
  } else if (args.scope === "favorites") {
    scopedBookmarks = favoriteMatches;
    scopedCommands = [];
  } else if (args.scope === "commands") {
    scopedBookmarks = [];
    scopedCommands = matchingCommands;
  } else {
    scopedBookmarks = matchingBookmarks;
    scopedCommands = matchingCommands;
  }

  return {
    bookmarks: scopedBookmarks.slice(0, limit).map(toEntry),
    commands: scopedCommands,
    counts,
    totalBookmarkMatches: scopedBookmarks.length,
  };
};

export const splitMatchSpans = (
  text: string,
  query: string
): readonly TextSpan[] => {
  const raw = query.trim();
  const needle = (raw.startsWith("#") ? raw.slice(1) : raw)
    .trim()
    .toLowerCase();
  if (needle === "" || text === "") {
    return text === "" ? [] : [{ match: false, text }];
  }
  const haystack = text.toLowerCase();
  const spans: TextSpan[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const foundAt = haystack.indexOf(needle, cursor);
    if (foundAt === -1) {
      spans.push({ match: false, text: text.slice(cursor) });
      break;
    }
    if (foundAt > cursor) {
      spans.push({ match: false, text: text.slice(cursor, foundAt) });
    }
    spans.push({
      match: true,
      text: text.slice(foundAt, foundAt + needle.length),
    });
    cursor = foundAt + needle.length;
  }
  return spans;
};
