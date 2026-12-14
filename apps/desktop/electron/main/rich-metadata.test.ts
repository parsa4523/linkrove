import { EMPTY_PAGE_METADATA } from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import {
  decodeEntities,
  enrichPageMetadata,
  extractAuthorFromHtml,
  extractDurationFromHtml,
  extractPriceFromHtml,
  fetchGitHubRich,
  formatIsoDuration,
  githubRepoOf,
  twitterStatusIdOf,
} from "./rich-metadata";

describe("URL & HTML rich extractors", () => {
  it("parses Twitter/X status IDs (including mobile subdomains) and GitHub owner/repo pairs", () => {
    expect(twitterStatusIdOf("https://x.com/vinoth/status/123456789")).toBe(
      "123456789"
    );
    expect(twitterStatusIdOf("https://mobile.x.com/user/status/77")).toBe("77");
    expect(
      twitterStatusIdOf("https://mobile.twitter.com/user/status/42?s=20")
    ).toBe("42");
    expect(twitterStatusIdOf("https://twitter.com/user/status/42?s=20")).toBe(
      "42"
    );
    expect(twitterStatusIdOf("https://x.com/vinoth")).toBeNull();

    expect(githubRepoOf("https://github.com/effect-ts/effect")).toEqual({
      owner: "effect-ts",
      repo: "effect",
    });
    expect(
      githubRepoOf("https://github.com/effect-ts/effect/issues/1")
    ).toBeNull();
    expect(githubRepoOf("https://github.com/explore")).toBeNull();
  });

  it("decodes HTML entities in a single pass without double-unescaping", () => {
    expect(
      decodeEntities("A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;")
    ).toBe("A & B <C> \"D\" 'E'");
    expect(decodeEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
    expect(decodeEntities("hello&nbsp;&#8217;&#x27;")).toBe("hello \u2019'");
  });

  it("parses meta tags regardless of attribute order", () => {
    expect(
      extractDurationFromHtml('<meta content="PT4M12S" itemprop="duration">')
    ).toBe("4:12");
    expect(
      extractPriceFromHtml(
        '<meta content="19.99" property="product:price:amount"><meta content="USD" property="product:price:currency">'
      )
    ).toBe("$19.99");
    expect(
      extractAuthorFromHtml(
        '<span itemprop="author"><link content="Ada Lovelace" itemprop="name"></span>'
      )
    ).toBe("Ada Lovelace");
  });

  it("encodes GitHub owner and repo segments in API requests", async () => {
    const requested: string[] = [];
    await fetchGitHubRich("https://github.com/org%20name/repo%231", (url) => {
      requested.push(url);
      return Promise.resolve(null);
    });
    expect(requested[0]).toBe(
      "https://api.github.com/repos/org%2520name/repo%25231"
    );
  });

  it("formats ISO-8601 and HTML durations cleanly", () => {
    expect(formatIsoDuration("PT2H23M10S")).toBe("2h 23m");
    expect(formatIsoDuration("PT3M05S")).toBe("3:05");
    expect(formatIsoDuration("PT42S")).toBe("0:42");
    expect(
      extractDurationFromHtml('<meta itemprop="duration" content="PT3M33S">')
    ).toBe("3:33");
    expect(extractDurationFromHtml('{"approxDurationMs":"139800"}')).toBe(
      "2:20"
    );
  });

  it("extracts product prices from meta tags and JSON-LD offers", () => {
    expect(
      extractPriceFromHtml(
        '<meta property="product:price:amount" content="2.715,00"><meta property="product:price:currency" content="EUR">'
      )
    ).toBe("2.715,00 €");
    expect(
      extractPriceFromHtml(
        '<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":"49.99","priceCurrency":"USD"}}</script>'
      )
    ).toBe("$49.99");
  });
});

describe("enrichPageMetadata", () => {
  it("enriches X/Twitter status links from syndication JSON", async () => {
    const result = await enrichPageMetadata({
      base: EMPTY_PAGE_METADATA,
      fetchJson: () =>
        Promise.resolve({
          photos: [{ url: "https://pbs.twimg.com/media/1.png" }],
          text: "iMessage icon in blue is kinda cute https://t.co/abc123",
          user: {
            name: "Vinoth",
            profile_image_url_https: "https://pbs.twimg.com/avatar.jpg",
            screen_name: "vinoth",
          },
        }),
      html: null,
      pageUrl: "https://x.com/vinoth/status/123456",
    });
    expect(result.image).toBe("https://pbs.twimg.com/media/1.png");
    expect(result.rich).toEqual({
      authorAvatar: "https://pbs.twimg.com/avatar.jpg",
      authorHandle: "@vinoth",
      authorName: "Vinoth",
      duration: null,
      forks: null,
      language: null,
      mediaImages: ["https://pbs.twimg.com/media/1.png"],
      price: null,
      stars: null,
      text: "iMessage icon in blue is kinda cute",
    });
  });

  it("enriches GitHub repos with stars, forks, and language", async () => {
    const result = await enrichPageMetadata({
      base: EMPTY_PAGE_METADATA,
      fetchJson: () =>
        Promise.resolve({
          description:
            "A fully-fledged functional effect system for TypeScript",
          forks_count: 937,
          language: "TypeScript",
          stargazers_count: 18_400,
        }),
      html: null,
      pageUrl: "https://github.com/effect-ts/effect",
    });
    expect(result.description).toBe(
      "A fully-fledged functional effect system for TypeScript"
    );
    expect(result.rich).toMatchObject({
      forks: 937,
      language: "TypeScript",
      stars: 18_400,
    });
  });

  it("enriches YouTube links with duration and oEmbed channel name", async () => {
    const result = await enrichPageMetadata({
      base: { ...EMPTY_PAGE_METADATA, title: "WWDC 2023 Keynote" },
      fetchJson: () => Promise.resolve({ author_name: "Apple" }),
      html: '<meta itemprop="duration" content="PT2H23M10S">',
      pageUrl: "https://www.youtube.com/watch?v=GYkq9Rgoj8E",
    });
    expect(result.rich).toMatchObject({
      authorName: "Apple",
      duration: "2h 23m",
    });
  });

  it("enriches Spotify links via oEmbed when HTML returns a generic Web Player title", async () => {
    const result = await enrichPageMetadata({
      base: { ...EMPTY_PAGE_METADATA, title: "Spotify - Web Player" },
      fetchJson: () =>
        Promise.resolve({
          author_name: "Tom Petty",
          thumbnail_url: "https://i.scdn.co/image/abc",
          title: "Love Is A Long Road",
        }),
      html: null,
      pageUrl: "https://open.spotify.com/track/632",
    });
    expect(result.title).toBe("Love Is A Long Road");
    expect(result.image).toBe("https://i.scdn.co/image/abc");
    expect(result.rich).toMatchObject({
      authorName: "Tom Petty",
    });
  });
});
