import { describe, expect, it } from "vitest";

import { detectSite } from "../../../lib/site-detect";
import { DEFAULT_COVER_RATIO } from "../../../ui/aspect-ratio";
import {
  cardLayoutOf,
  coverRatioOf,
  displayTitleOf,
  estimateCardHeight,
  extractPriceBadge,
  isSmallSquareCover,
  normalizeCardSize,
  resolveCardSpec,
} from "./card-spec";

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
    expect(coverRatioOf(null, { height: 1200, width: 900 })).toBe("900 / 1200");
  });

  it("undefined aspect behaves like dynamic", () => {
    expect(coverRatioOf(undefined, { height: 9, width: 16 })).toBe("16 / 9");
  });

  it("clamps a too-tall natural ratio up to 0.65 / 1", () => {
    expect(coverRatioOf(null, { height: 2000, width: 800 })).toBe("0.65 / 1");
    expect(coverRatioOf(null, { height: 100, width: 50 })).toBe("0.65 / 1");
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

describe("cardLayoutOf & site helpers", () => {
  it("routes OG articles to split and tall images to full-bleed", () => {
    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 630, width: 1200 },
        hasCover: true,
        repoPath: null,
        variant: "article",
      })
    ).toBe("split");

    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 1200, width: 900 },
        hasCover: true,
        repoPath: null,
        variant: "image",
      })
    ).toBe("full-bleed");
  });

  it("routes small square icons to inset-square and music to full-bleed", () => {
    expect(isSmallSquareCover({ height: 256, width: 256 })).toBe(true);
    expect(isSmallSquareCover({ height: 1000, width: 1000 })).toBe(false);

    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 256, width: 256 },
        hasCover: true,
        repoPath: null,
        variant: "article",
      })
    ).toBe("inset-square");

    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: "spotify",
        dims: { height: 640, width: 640 },
        hasCover: true,
        repoPath: null,
        variant: "music",
      })
    ).toBe("full-bleed");
  });

  it("routes coverless code/social/plain cards to their alive variants", () => {
    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 600, width: 1200 },
        hasCover: true,
        repoPath: "effect-ts/effect",
        variant: "code",
      })
    ).toBe("code");

    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: null,
        dims: {},
        hasCover: false,
        repoPath: "effect-ts/effect",
        variant: "code",
      })
    ).toBe("code");

    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: null,
        dims: {},
        hasCover: false,
        repoPath: null,
        variant: "social",
      })
    ).toBe("social");

    expect(
      cardLayoutOf({
        aspect: null,
        coverSource: null,
        dims: {},
        hasCover: false,
        repoPath: null,
        variant: "article",
      })
    ).toBe("plain");
  });

  it("extracts price badges for shopping bookmarks", () => {
    expect(extractPriceBadge("Leica M11", "Available now for 8.750,00 €")).toBe(
      "8.750,00 €"
    );
    expect(extractPriceBadge("Wool Coat ($350)", null)).toBe("$350");
    expect(extractPriceBadge("Desk Lamp", "No price listed")).toBeNull();
  });

  it("replaces generic player placeholder titles with fetched metadata titles", () => {
    const spotify = detectSite("https://open.spotify.com/track/632");
    expect(
      displayTitleOf("Spotify - Web Player", spotify.domain, spotify.brand, {
        description: null,
        image: null,
        logo: null,
        title: "Love Is A Long Road",
      })
    ).toBe("Love Is A Long Road");

    // User-customized or specific titles are preserved over fetched titles.
    expect(
      displayTitleOf("My GTA VI Track", spotify.domain, spotify.brand, {
        description: null,
        image: null,
        logo: null,
        title: "Love Is A Long Road",
      })
    ).toBe("My GTA VI Track");
  });

  it("resolves dynamic size tiers and quiet chrome across variants", () => {
    // Tall image artwork uses quiet chrome (details on hover).
    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 1200, width: 900 },
        hasCover: true,
        repoPath: null,
        variant: "image",
      })
    ).toEqual({
      chrome: "quiet",
      coverRatio: "900 / 1200",
      mode: "full-bleed",
      size: "tall",
    });

    // Docs cards resolve to compact inset-square even with landscape OG dims.
    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 630, width: 1200 },
        hasCover: true,
        repoPath: null,
        variant: "docs",
      })
    ).toMatchObject({
      mode: "inset-square",
      size: "compact",
    });

    // Bare coverless repo link without stats/excerpt renders compact code bar.
    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: null,
        dims: {},
        hasCover: false,
        hasExcerpt: false,
        hasRichStats: false,
        repoPath: "pmndrs/zustand",
        variant: "code",
      })
    ).toMatchObject({
      mode: "code",
      size: "compact",
    });

    // Repo with stats/description renders standard code card.
    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: null,
        dims: {},
        hasCover: false,
        hasExcerpt: true,
        hasRichStats: true,
        repoPath: "effect-ts/effect",
        variant: "code",
      })
    ).toMatchObject({
      mode: "code",
      size: "standard",
    });

    // Short coverless quote article keeps standard size for expressive quote scale.
    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: null,
        dims: {},
        hasCover: false,
        hasExcerpt: false,
        repoPath: null,
        titleLength: 64,
        variant: "article",
      })
    ).toMatchObject({
      mode: "plain",
      size: "standard",
    });
  });

  it("honors explicit sizeOverride across compact, standard, and tall tiers", () => {
    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 180, width: 320 },
        hasCover: true,
        repoPath: "effect-ts/effect",
        sizeOverride: "tall",
        variant: "code",
      })
    ).toMatchObject({
      mode: "split",
      size: "tall",
    });

    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 630, width: 1200 },
        hasCover: true,
        repoPath: null,
        sizeOverride: "tall",
        variant: "article",
      })
    ).toEqual({
      chrome: "full",
      coverRatio: "3 / 4",
      mode: "full-bleed",
      size: "tall",
    });

    expect(
      resolveCardSpec({
        aspect: "square",
        coverSource: "opengraph",
        dims: { height: 630, width: 1200 },
        hasCover: true,
        repoPath: null,
        sizeOverride: "tall",
        variant: "article",
      })
    ).toMatchObject({
      coverRatio: "1 / 1",
      mode: "full-bleed",
      size: "tall",
    });

    expect(
      resolveCardSpec({
        aspect: null,
        coverSource: "opengraph",
        dims: { height: 630, width: 1200 },
        hasCover: true,
        repoPath: null,
        sizeOverride: "compact",
        variant: "article",
      })
    ).toMatchObject({
      mode: "inset-square",
      size: "compact",
    });
  });

  it("estimates initial card heights by spec and column width", () => {
    const compactHeight = estimateCardHeight(
      {
        chrome: "full",
        coverRatio: "1 / 1",
        mode: "inset-square",
        size: "compact",
      },
      280
    );
    const tallHeight = estimateCardHeight(
      {
        chrome: "quiet",
        coverRatio: "3 / 4",
        mode: "full-bleed",
        size: "tall",
      },
      280
    );
    expect(compactHeight).toBeLessThan(120);
    expect(tallHeight).toBe(Math.round(280 / 0.75));
  });

  it("normalizes cardSize strings and drops invalid values", () => {
    expect(normalizeCardSize("compact")).toBe("compact");
    expect(normalizeCardSize("standard")).toBe("standard");
    expect(normalizeCardSize("tall")).toBe("tall");
    expect(normalizeCardSize("giant")).toBeNull();
    expect(normalizeCardSize(null)).toBeNull();
    expect(normalizeCardSize()).toBeNull();
  });
});
