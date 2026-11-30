import { describe, expect, it } from "vitest";

import {
  filterPalette,
  nextPaletteScope,
  splitMatchSpans,
} from "./palette-model";
import type { PaletteBookmarkInput, PaletteCommandSpec } from "./palette-model";

const BOOKMARKS: readonly PaletteBookmarkInput[] = [
  {
    collectionName: "Engineering",
    createdAt: "2026-11-28T10:00:00.000Z",
    favorite: true,
    id: "bm-1",
    tags: ["ts", "effect"],
    title: "Effect 4 Architecture",
    url: "https://effect.website/docs",
    urlNormalized: "effect.website/docs",
  },
  {
    collectionName: "UI Systems",
    createdAt: "2026-11-29T10:00:00.000Z",
    favorite: false,
    id: "bm-2",
    tags: ["react"],
    title: "cmdk Menu",
    url: "https://github.com/pacocoursey/cmdk",
    urlNormalized: "github.com/pacocoursey/cmdk",
  },
  {
    collectionName: null,
    createdAt: "2026-11-30T10:00:00.000Z",
    favorite: true,
    id: "bm-3",
    tags: ["design", "ux"],
    title: "Linear Craft",
    url: "https://linear.app/method",
    urlNormalized: "linear.app/method",
  },
];

const COMMANDS: readonly PaletteCommandSpec[] = [
  {
    id: "new-bookmark",
    keywords: ["add", "create"],
    label: "New bookmark",
    shortcut: "⌘ N",
  },
  {
    id: "settings",
    keywords: ["preferences"],
    label: "Open settings",
    shortcut: "⌘ ,",
  },
];

describe("palette-model", () => {
  it("orders recent bookmarks newest first and computes scope counts", () => {
    const result = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      query: "",
      scope: "all",
    });
    expect(result.bookmarks.map((entry) => entry.id)).toEqual([
      "bm-3",
      "bm-2",
      "bm-1",
    ]);
    expect(result.commands).toHaveLength(2);
    expect(result.counts).toEqual({
      all: 5,
      bookmarks: 3,
      commands: 2,
      favorites: 2,
    });
  });

  it("matches by title, url, collection, or tag and trims whitespace", () => {
    const byCollection = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      query: "  engineering ",
      scope: "all",
    });
    expect(byCollection.bookmarks.map((entry) => entry.id)).toEqual(["bm-1"]);
    expect(byCollection.commands).toEqual([]);

    const byTagPrefix = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      query: "#des",
      scope: "all",
    });
    expect(byTagPrefix.bookmarks.map((entry) => entry.id)).toEqual(["bm-3"]);
    expect(byTagPrefix.commands).toEqual([]);
  });

  it("does not match random bookmark ids", () => {
    const result = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      query: "bm-2",
      scope: "all",
    });
    expect(result.bookmarks).toEqual([]);
  });

  it("filters by scope and respects result limits", () => {
    const favs = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      query: "",
      scope: "favorites",
    });
    expect(favs.bookmarks.map((entry) => entry.id)).toEqual(["bm-3", "bm-1"]);
    expect(favs.commands).toEqual([]);

    const cmds = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      query: "pref",
      scope: "commands",
    });
    expect(cmds.bookmarks).toEqual([]);
    expect(cmds.commands.map((item) => item.id)).toEqual(["settings"]);

    const limited = filterPalette({
      bookmarks: BOOKMARKS,
      commands: COMMANDS,
      limit: 2,
      query: "",
      scope: "bookmarks",
    });
    expect(limited.bookmarks).toHaveLength(2);
    expect(limited.totalBookmarkMatches).toBe(3);
  });

  it("cycles scopes forward and backward", () => {
    expect(nextPaletteScope("all", 1)).toBe("bookmarks");
    expect(nextPaletteScope("commands", 1)).toBe("all");
    expect(nextPaletteScope("all", -1)).toBe("commands");
  });

  it("splits text into case-insensitive highlight spans", () => {
    expect(splitMatchSpans("Effect 4 Architecture", "effect")).toEqual([
      { match: true, text: "Effect" },
      { match: false, text: " 4 Architecture" },
    ]);
    expect(splitMatchSpans("Linear Craft", "#craft")).toEqual([
      { match: false, text: "Linear " },
      { match: true, text: "Craft" },
    ]);
    expect(splitMatchSpans("Linear Craft", "")).toEqual([
      { match: false, text: "Linear Craft" },
    ]);
  });
});
