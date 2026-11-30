import { describe, expect, it, vi } from "vitest";

import type { AppEvolu } from "../../../evolu/store";
import {
  addTagByName,
  commitField,
  findDuplicateBookmark,
  isValidUrl,
  normalizeInputUrl,
} from "./commits";
import type { NodeRow } from "./commits";

const stubEvolu = {} as AppEvolu;

const makeNode = (overrides: Partial<NodeRow> = {}): NodeRow => ({
  aspect: null,
  createdAt: null,
  description: null,
  favoritedAt: null,
  id: "node-1",
  parentId: null,
  title: "Linear",
  url: "https://linear.app",
  ...overrides,
});

describe("normalizeInputUrl & isValidUrl", () => {
  it("prepends https:// to bare domains and localhost", () => {
    expect(normalizeInputUrl("linear.app/method")).toBe(
      "https://linear.app/method"
    );
    expect(normalizeInputUrl("localhost:3000/docs")).toBe(
      "https://localhost:3000/docs"
    );
    expect(normalizeInputUrl("//example.com/a")).toBe("https://example.com/a");
    expect(normalizeInputUrl("http://example.com")).toBe("http://example.com");
  });

  it("rejects unsafe or incomplete schemes", () => {
    const unsafeScheme = ["java", "script:alert(1)"].join("");
    expect(isValidUrl(normalizeInputUrl(unsafeScheme))).toBe(false);
    expect(isValidUrl(normalizeInputUrl("ftp://example.com"))).toBe(false);
    expect(isValidUrl(normalizeInputUrl("not a url"))).toBe(false);
    expect(isValidUrl(normalizeInputUrl("https://"))).toBe(false);
    expect(isValidUrl(normalizeInputUrl("github.com/org/repo"))).toBe(true);
  });
});

describe("findDuplicateBookmark", () => {
  it("matches normalized URLs and prefers live rows over archived rows", () => {
    const rows = [
      {
        deletedAt: "2026-01-01T00:00:00.000Z",
        id: "archived-1",
        parentId: null,
        title: "Old Copy",
        url: "https://example.com/post",
        urlNormalized: "https://example.com/post",
      },
      {
        deletedAt: null,
        id: "live-1",
        parentId: "col-1",
        title: "Live Copy",
        url: "https://example.com/post?utm_source=x",
        urlNormalized: "https://example.com/post",
      },
    ];
    expect(
      findDuplicateBookmark("https://example.com/post?utm_medium=y", rows)
    ).toEqual({
      id: "live-1",
      parentId: "col-1",
      title: "Live Copy",
      trashed: false,
    });
    expect(
      findDuplicateBookmark("https://example.com/post", [rows[0]])
    ).toEqual({
      id: "archived-1",
      parentId: null,
      title: "Old Copy",
      trashed: true,
    });
  });
});

describe("addTagByName", () => {
  it("dedupes pending tags case-insensitively and rejects deleted tag names", () => {
    const onError = vi.fn();
    const onPendingAdd = vi.fn();
    const onReset = vi.fn();
    const onToggle = vi.fn();

    const okFirst = addTagByName({
      allNames: [{ deletedAt: null, id: "t1", name: "Design" }],
      evolu: stubEvolu,
      mode: "add",
      nodeId: null,
      nodeTagRows: [],
      onError,
      onPendingAdd,
      onReset,
      onToggle,
      pendingTags: ["design"],
      rawName: "DESIGN",
    });
    expect(okFirst).toBe(true);
    expect(onPendingAdd).not.toHaveBeenCalled();

    const okDeleted = addTagByName({
      allNames: [
        {
          deletedAt: "2026-01-01T00:00:00.000Z",
          id: "t2",
          name: "OldTag",
        },
      ],
      evolu: stubEvolu,
      mode: "add",
      nodeId: null,
      nodeTagRows: [],
      onError,
      onPendingAdd,
      onReset,
      onToggle,
      pendingTags: [],
      rawName: "oldtag",
    });
    expect(okDeleted).toBe(false);
    expect(onError).toHaveBeenCalledWith("Name is reserved by a deleted tag");
  });
});

describe("commitField", () => {
  it("ignores invalid URLs and commits normalized URL + description changes", () => {
    const onCommit = vi.fn();
    commitField({
      description: "",
      node: makeNode(),
      onCommit,
      title: "Linear",
      url: "not a link",
    });
    expect(onCommit).not.toHaveBeenCalled();

    commitField({
      description: "Fast product tool",
      node: makeNode(),
      onCommit,
      title: "Linear",
      url: "linear.app",
    });
    expect(onCommit).toHaveBeenCalledWith({
      description: "Fast product tool",
      nodeId: "node-1",
      title: "Linear",
      url: "https://linear.app",
    });
  });
});
