import { describe, expect, it } from "vitest";

import { installEvoluNodePolyfills } from "./polyfill.ts";

describe("installEvoluNodePolyfills", () => {
  it("getOrInsert returns the stored value when the key exists", () => {
    installEvoluNodePolyfills();
    const map = new Map<string, number>([["k", 1]]);
    expect(map.getOrInsert("k", 2)).toBe(1);
    expect(map.size).toBe(1);
  });

  it("getOrInsert inserts and returns the default when the key is missing", () => {
    const map = new Map<string, number>();
    expect(map.getOrInsert("k", 2)).toBe(2);
    expect(map.get("k")).toBe(2);
  });

  it("getOrInsertComputed skips the callback when the key exists", () => {
    const map = new Map<string, number>([["k", 1]]);
    let calls = 0;
    const value = map.getOrInsertComputed("k", () => {
      calls += 1;
      return 9;
    });
    expect(value).toBe(1);
    expect(calls).toBe(0);
  });

  it("getOrInsertComputed inserts the callback result when missing", () => {
    const map = new Map<string, number>();
    const value = map.getOrInsertComputed("k", (key) => key.length);
    expect(value).toBe(1);
    expect(map.get("k")).toBe(1);
  });

  it("WeakMap variants insert and return existing values", () => {
    const weak = new WeakMap<object, string>();
    const key = {};
    expect(weak.getOrInsert(key, "first")).toBe("first");
    expect(weak.getOrInsert(key, "second")).toBe("first");
    let calls = 0;
    expect(
      weak.getOrInsertComputed(key, () => {
        calls += 1;
        return "third";
      })
    ).toBe("first");
    expect(calls).toBe(0);
  });
});
