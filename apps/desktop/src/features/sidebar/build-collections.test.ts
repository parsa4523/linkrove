import { describe, expect, it } from "vitest";

import { buildCollections } from "./build-collections";

describe("buildCollections", () => {
  it("builds a tree with subtree counts from mixed rows", () => {
    const tree = buildCollections([
      {
        deletedAt: null,
        id: "c1",
        kind: "collection",
        parentId: null,
        title: "Dev",
      },
      {
        deletedAt: null,
        id: "c2",
        kind: "collection",
        parentId: "c1",
        title: "Rust",
      },
      {
        deletedAt: null,
        id: "b1",
        kind: "bookmark",
        parentId: "c2",
        title: "effect",
      },
      {
        deletedAt: null,
        id: "b2",
        kind: "bookmark",
        parentId: "c1",
        title: "ts",
      },
    ]);
    expect(tree).toEqual([
      {
        children: [{ children: [], count: 1, id: "c2", title: "Rust" }],
        count: 2,
        id: "c1",
        title: "Dev",
      },
    ]);
  });

  it("drops trashed collections from the tree", () => {
    const tree = buildCollections([
      {
        deletedAt: null,
        id: "c1",
        kind: "collection",
        parentId: null,
        title: "Live",
      },
      {
        deletedAt: "2026-01-01",
        id: "c2",
        kind: "collection",
        parentId: null,
        title: "Gone",
      },
    ]);
    expect(tree).toEqual([{ children: [], count: 0, id: "c1", title: "Live" }]);
  });

  it("hides children of a trashed collection (no FK cascade, archive semantics)", () => {
    const tree = buildCollections([
      {
        deletedAt: "2026-01-01",
        id: "dead",
        kind: "collection",
        parentId: null,
        title: "Dead",
      },
      {
        deletedAt: null,
        id: "child",
        kind: "collection",
        parentId: "dead",
        title: "Orphan",
      },
    ]);
    expect(tree).toEqual([]);
  });

  it("excludes trashed bookmarks from parent counts", () => {
    const tree = buildCollections([
      {
        deletedAt: null,
        id: "c1",
        kind: "collection",
        parentId: null,
        title: "Dev",
      },
      {
        deletedAt: null,
        id: "b1",
        kind: "bookmark",
        parentId: "c1",
        title: "live",
      },
      {
        deletedAt: "2026-01-01",
        id: "b2",
        kind: "bookmark",
        parentId: "c1",
        title: "gone",
      },
    ]);
    expect(tree[0]?.count).toBe(1);
  });
});
