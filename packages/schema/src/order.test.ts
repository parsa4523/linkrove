import { describe, expect, it } from "vitest";

import { appendOrderKey, orderKeyBetween } from "./order.ts";

describe("order keys", () => {
  it("appends after the last sibling and starts at a0 for empty collections", () => {
    expect(appendOrderKey([])).toBe("a0");
    expect(appendOrderKey(["a0"])).toBe("a1");
    expect(appendOrderKey(["a0", "a1"])).toBe("a2");
    // Fractional tails roll into a fresh integer head when appending.
    expect(appendOrderKey(["a0:i"])).toBe("a1");
  });

  it("interpolates between siblings, including collection edges", () => {
    expect(orderKeyBetween(null, "a0")).toBe("Zz");
    expect(orderKeyBetween("a0", "a1")).toBe("a0V");
    expect(orderKeyBetween("a0", null)).toBe("a1");
  });
});
