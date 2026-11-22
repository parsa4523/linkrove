import { describe, expect, it } from "vitest";

import { DEFAULT_COVER_RATIO } from "../../../ui/aspect-ratio";
import { coverRatioOf } from "./save-card";

describe("coverRatioOf", () => {
  it("an explicit aspect override wins over any dims", () => {
    expect(coverRatioOf("landscape", { height: 3000, width: 500 })).toBe(
      "4 / 3"
    );
    expect(coverRatioOf("portrait", { height: 100, width: 400 })).toBe("3 / 4");
    expect(coverRatioOf("square", { height: 900, width: 1600 })).toBe("1 / 1");
    // Override wins even with no dims at all.
    expect(coverRatioOf("square", {})).toBe("1 / 1");
  });

  it("null aspect is dynamic and uses the natural ratio", () => {
    expect(coverRatioOf(null, { height: 630, width: 1200 })).toBe("1200 / 630");
    expect(coverRatioOf(null, { height: 1000, width: 1500 })).toBe(
      "1500 / 1000"
    );
  });

  it("undefined aspect behaves like dynamic", () => {
    expect(coverRatioOf(undefined, { height: 9, width: 16 })).toBe("16 / 9");
  });

  it("clamps a too-tall natural ratio up to 1 / 1", () => {
    expect(coverRatioOf(null, { height: 2000, width: 800 })).toBe("1 / 1");
    expect(coverRatioOf(null, { height: 100, width: 99 })).toBe("1 / 1");
  });

  it("clamps a too-wide natural ratio down to 2.2 / 1", () => {
    expect(coverRatioOf(null, { height: 500, width: 3000 })).toBe("2.2 / 1");
    expect(coverRatioOf(null, { height: 10, width: 23 })).toBe("2.2 / 1");
  });

  it("a ratio inside the band renders exact", () => {
    expect(coverRatioOf(null, { height: 1, width: 1 })).toBe("1 / 1");
    expect(coverRatioOf(null, { height: 10, width: 22 })).toBe("22 / 10");
  });

  it("zero or negative dims are guarded to the default", () => {
    expect(coverRatioOf(null, { height: 0, width: 1200 })).toBe(
      DEFAULT_COVER_RATIO
    );
    expect(coverRatioOf(null, { height: 630, width: 0 })).toBe(
      DEFAULT_COVER_RATIO
    );
    expect(coverRatioOf(null, { height: -5, width: 100 })).toBe(
      DEFAULT_COVER_RATIO
    );
    expect(coverRatioOf(null, { height: 630, width: -100 })).toBe(
      DEFAULT_COVER_RATIO
    );
  });

  it("missing or null dims fall back to the design default", () => {
    expect(coverRatioOf(null, {})).toBe(DEFAULT_COVER_RATIO);
    expect(coverRatioOf(null, { height: null, width: null })).toBe(
      DEFAULT_COVER_RATIO
    );
    expect(coverRatioOf(null, { height: 630, width: null })).toBe(
      DEFAULT_COVER_RATIO
    );
    expect(coverRatioOf(null, { height: null, width: 1200 })).toBe(
      DEFAULT_COVER_RATIO
    );
    // Unknown aspect strings also fall to dynamic behavior.
    expect(coverRatioOf("panorama", { height: 9, width: 16 })).toBe("16 / 9");
    expect(coverRatioOf("panorama", {})).toBe(DEFAULT_COVER_RATIO);
  });
});
