import { describe, expect, it } from "vitest";

import { installEvoluNodePolyfills } from "./polyfill.ts";

/**
 * Temporarily removes the upsert prototype methods, installs our polyfill,
 * runs `fn`, and restores the original descriptors so tests always exercise
 * the polyfill path even on runtimes with native ES Upsert support.
 */
const withPolyfilledUpsert = (fn: () => void): void => {
  const targets: readonly (readonly [object, string])[] = [
    [Map.prototype, "getOrInsert"],
    [Map.prototype, "getOrInsertComputed"],
    [WeakMap.prototype, "getOrInsert"],
    [WeakMap.prototype, "getOrInsertComputed"],
  ];
  const saved = targets.map(([target, name]) => ({
    descriptor: Object.getOwnPropertyDescriptor(target, name),
    name,
    target,
  }));
  for (const { name, target } of saved) {
    Reflect.deleteProperty(target, name);
  }
  try {
    installEvoluNodePolyfills();
    fn();
  } finally {
    for (const { descriptor, name, target } of saved) {
      if (descriptor === undefined) {
        Reflect.deleteProperty(target, name);
      } else {
        Object.defineProperty(target, name, descriptor);
      }
    }
  }
};

describe("installEvoluNodePolyfills", () => {
  it("getOrInsert returns the stored value when the key exists", () => {
    withPolyfilledUpsert(() => {
      const map = new Map<string, number>([["k", 1]]);
      expect(map.getOrInsert("k", 2)).toBe(1);
      expect(map.size).toBe(1);
    });
  });

  it("getOrInsert inserts and returns the default when the key is missing", () => {
    withPolyfilledUpsert(() => {
      const map = new Map<string, number>();
      expect(map.getOrInsert("k", 2)).toBe(2);
      expect(map.get("k")).toBe(2);
    });
  });

  it("getOrInsert preserves stored null and undefined values without overwriting", () => {
    withPolyfilledUpsert(() => {
      const map = new Map<string, string | null | undefined>([
        ["nil", null],
        ["undef", undefined],
      ]);
      expect(map.getOrInsert("nil", "fallback")).toBeNull();
      expect(map.get("nil")).toBeNull();
      expect(map.getOrInsert("undef", "fallback")).toBeUndefined();
      expect(map.has("undef")).toBe(true);
      expect(map.get("undef")).toBeUndefined();
    });
  });

  it("getOrInsertComputed skips the callback when the key exists", () => {
    withPolyfilledUpsert(() => {
      const map = new Map<string, number>([["k", 1]]);
      let calls = 0;
      const value = map.getOrInsertComputed("k", () => {
        calls += 1;
        return 9;
      });
      expect(value).toBe(1);
      expect(calls).toBe(0);
    });
  });

  it("getOrInsertComputed preserves stored null and undefined without invoking callback", () => {
    withPolyfilledUpsert(() => {
      const map = new Map<string, string | null | undefined>([
        ["nil", null],
        ["undef", undefined],
      ]);
      let calls = 0;
      const compute = (): string => {
        calls += 1;
        return "computed";
      };
      expect(map.getOrInsertComputed("nil", compute)).toBeNull();
      expect(map.getOrInsertComputed("undef", compute)).toBeUndefined();
      expect(calls).toBe(0);
      expect(map.get("nil")).toBeNull();
      expect(map.has("undef")).toBe(true);
      expect(map.get("undef")).toBeUndefined();
    });
  });

  it("getOrInsertComputed inserts the callback result when missing", () => {
    withPolyfilledUpsert(() => {
      const map = new Map<string, number>();
      const value = map.getOrInsertComputed("k", (key) => key.length);
      expect(value).toBe(1);
      expect(map.get("k")).toBe(1);
    });
  });

  it("WeakMap variants insert, return existing, and preserve null/undefined values", () => {
    withPolyfilledUpsert(() => {
      const weak = new WeakMap<object, string | null | undefined>();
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

      const nullKey = {};
      const undefKey = {};
      weak.set(nullKey, null);
      weak.set(undefKey, undefined);
      expect(weak.getOrInsert(nullKey, "fallback")).toBeNull();
      expect(weak.getOrInsert(undefKey, "fallback")).toBeUndefined();
      expect(
        weak.getOrInsertComputed(nullKey, () => {
          calls += 1;
          return "computed";
        })
      ).toBeNull();
      expect(
        weak.getOrInsertComputed(undefKey, () => {
          calls += 1;
          return "computed";
        })
      ).toBeUndefined();
      expect(calls).toBe(0);
    });
  });
});
