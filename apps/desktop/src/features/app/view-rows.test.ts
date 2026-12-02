import { describe, expect, it } from "vitest";

import type { CardRow } from "../bookmarks/cards/save-card";
import {
  buildBookmarkTagIndex,
  childCollectionsOf,
  crumbsOf,
  filterRowsByTerm,
  selectViewRows,
  toCardRow,
} from "./view-rows";

const rowOf = (over: Partial<CardRow>): CardRow => ({
  aspect: null,
  coverHeight: null,
  coverWidth: null,
  createdAt: null,
  deletedAt: null,
  favoritedAt: null,
  id: "id",
  kind: "bookmark",
  lastSeenAt: null,
  parentId: null,
  tagNames: null,
  title: "t",
  updatedAt: undefined,
  url: null,
  ...over,
});

describe("crumbsOf", () => {
  const rows = [
    { id: "a", parentId: null, title: "Alpha" },
    { id: "b", parentId: "a", title: "Beta" },
    { id: "c", parentId: "b", title: "Gamma" },
  ];

  it("returns nothing for the root view", () => {
    expect(crumbsOf(null, rows)).toEqual([]);
  });

  it("builds the path root → current", () => {
    expect(crumbsOf("c", rows)).toEqual([
      { id: "a", title: "Alpha" },
      { id: "b", title: "Beta" },
      { id: "c", title: "Gamma" },
    ]);
  });

  it("truncates when an ancestor is missing", () => {
    expect(
      crumbsOf("c", [rows[2] ?? { id: "c", parentId: "b", title: "Gamma" }])
    ).toEqual([{ id: "c", title: "Gamma" }]);
  });

  it("stops at a cycle instead of looping", () => {
    const cyclic = [
      { id: "x", parentId: "y", title: "X" },
      { id: "y", parentId: "x", title: "Y" },
    ];
    const crumbs = crumbsOf("x", cyclic);
    expect(crumbs.length).toBe(2);
  });
});

describe("filterRowsByTerm", () => {
  const rows = [
    rowOf({ id: "1", title: "Rust docs", url: "https://doc.rust-lang.org" }),
    rowOf({ id: "2", title: "Go blog", url: "https://go.dev/blog" }),
    rowOf({ id: "3", tagNames: "rust\u001Ffood", title: "Cooking" }),
  ];

  it("passes rows through for an empty term", () => {
    expect(filterRowsByTerm(rows, "  ")).toEqual(rows);
  });

  it("matches title case-insensitively", () => {
    expect(filterRowsByTerm(rows, "rust docs").map((r) => r.id)).toEqual(["1"]);
  });

  it("matches url and tag names", () => {
    expect(filterRowsByTerm(rows, "go.dev").map((r) => r.id)).toEqual(["2"]);
    expect(filterRowsByTerm(rows, "food").map((r) => r.id)).toEqual(["3"]);
  });
});

describe("childCollectionsOf", () => {
  const collections = [
    { id: "a", parentId: null, title: "Alpha" },
    { id: "b", parentId: "a", title: "Beta" },
    { id: "c", parentId: "a", title: "" },
    { id: "d", parentId: "b", title: "Delta" },
  ];

  it("lists direct children with counts, untitled becomes Untitled", () => {
    const children = childCollectionsOf(
      "a",
      collections,
      new Map([
        ["b", 4],
        ["c", 0],
      ])
    );
    expect(children).toEqual([
      { count: 4, id: "b", title: "Beta" },
      { count: 0, id: "c", title: "Untitled" },
    ]);
  });

  it("root children come from a null parent", () => {
    const children = childCollectionsOf(null, collections, new Map());
    expect(children.map((c) => c.id)).toEqual(["a"]);
  });
});

describe("buildBookmarkTagIndex & selectViewRows", () => {
  const sampleBookmarks = [
    {
      aspect: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
      favoritedAt: "2026-01-02T00:00:00.000Z",
      id: "b1",
      lastSeenAt: null,
      parentId: "c1",
      title: "One",
      url: "https://one.example",
    },
    {
      aspect: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
      favoritedAt: null,
      id: "b2",
      lastSeenAt: null,
      parentId: null,
      title: "Two",
      url: "https://two.example",
    },
    {
      aspect: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      deletedAt: "2026-01-03T00:00:00.000Z",
      favoritedAt: null,
      id: "b3",
      lastSeenAt: null,
      parentId: "c1",
      title: "Three",
      url: "https://three.example",
    },
  ];
  const liveBookmarks = sampleBookmarks.filter((b) => b.deletedAt === null);

  it("indexes active tags and skips unknown/deleted tags", () => {
    const index = buildBookmarkTagIndex(
      [
        { name: "work", tagId: "t1" },
        { name: "", tagId: "t2" },
      ],
      [
        { bookmarkId: "b1", tagId: "t1" },
        { bookmarkId: "b2", tagId: "t1" },
        { bookmarkId: "b1", tagId: "t-deleted" },
        { bookmarkId: "b2", tagId: "t2" },
      ]
    );
    expect([...(index.bookmarkIdsByTag.get("t1") ?? [])]).toEqual(["b1", "b2"]);
    expect(index.tagNamesByBookmark.get("b1")).toEqual(["work"]);
    expect(index.tagStringsByBookmark.get("b1")).toBe("work");
    expect(index.bookmarkIdsByTag.has("t-deleted")).toBe(false);
  });

  it("selects rows for every view synchronously", () => {
    const { bookmarkIdsByTag } = buildBookmarkTagIndex(
      [{ name: "work", tagId: "t1" }],
      [{ bookmarkId: "b2", tagId: "t1" }]
    );
    const ids = (args: Partial<Parameters<typeof selectViewRows>[0]>) =>
      selectViewRows({
        activeTagId: null,
        allBookmarkRows: sampleBookmarks,
        bookmarkIdsByTag,
        currentCollectionId: null,
        libraryView: "all",
        liveBookmarks,
        ...args,
      }).map((row) => row.id);

    expect(ids({})).toEqual(["b1", "b2"]);
    expect(ids({ currentCollectionId: "c1" })).toEqual(["b1"]);
    expect(ids({ activeTagId: "t1" })).toEqual(["b2"]);
    expect(ids({ libraryView: "favorites" })).toEqual(["b1"]);
    expect(ids({ libraryView: "unsorted" })).toEqual(["b2"]);
    expect(ids({ libraryView: "archive" })).toEqual(["b3"]);
  });

  it("preserves cardSize when narrowing to CardRow", () => {
    const narrowed = toCardRow({
      aspect: null,
      cardSize: "compact",
      createdAt: null,
      deletedAt: null,
      id: "b1",
      lastSeenAt: null,
      parentId: null,
      title: "Docs",
      url: "https://developer.mozilla.org",
    });
    expect(narrowed.cardSize).toBe("compact");
  });
});
