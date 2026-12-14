// Page-metadata extraction tests: inline HTML fixtures, no network - the
// logo-favicon resolver is stubbed (the real one validates candidates with
// live fetches; see page-metadata.ts).
import type { PageMetadata } from "@bookmark/extension-protocol";
import { SqlError } from "@bookmark/server-core/sql";
import type { PageMetadataRow } from "@bookmark/server-core/sql";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  createExtractPageMetadata,
  isWebUrl,
  metadataForUrl,
} from "./page-metadata";
import type { LogoFaviconOptions } from "./page-metadata";

/** Resolver stub: accepts every candidate so markup icons resolve as logo. */
const acceptAllFavicons = ((faviconUrl: string) =>
  Promise.resolve({
    url: faviconUrl,
  })) as unknown as NonNullable<LogoFaviconOptions>["resolveFaviconUrl"];

/** Resolver stub that rejects everything (no logo anywhere). */
const rejectAllFavicons = (() =>
  Promise.resolve()) as unknown as NonNullable<LogoFaviconOptions>["resolveFaviconUrl"];

const extract = createExtractPageMetadata({
  resolveFaviconUrl: acceptAllFavicons,
});
const extractNoLogo = createExtractPageMetadata({
  resolveFaviconUrl: rejectAllFavicons,
});

describe("isWebUrl", () => {
  it("accepts http(s) URLs", () => {
    expect(isWebUrl("https://example.com")).toBe(true);
    expect(isWebUrl("http://example.com")).toBe(true);
  });

  it("rejects non-web schemes", () => {
    expect(isWebUrl("file:///tmp/x")).toBe(false);
    expect(isWebUrl("chrome://settings")).toBe(false);
    expect(isWebUrl("data:text/plain,hi")).toBe(false);
    expect(isWebUrl("")).toBe(false);
  });
});

describe("extractPageMetadata", () => {
  const pageUrl = "https://example.com/post/1";

  it("extracts og:title + og:image + og:description", async () => {
    const html = `<!doctype html><html><head>
      <meta property="og:title" content="Hello World">
      <meta property="og:image" content="https://cdn.example.com/cover.jpg">
      <meta property="og:description" content="A page about things">
    </head><body></body></html>`;
    await expect(extractNoLogo(pageUrl, html)).resolves.toEqual({
      description: "A page about things",
      image: "https://cdn.example.com/cover.jpg",
      logo: null,
      title: "Hello World",
    });
  });

  it("falls back to twitter:image when no og:image", async () => {
    const html = `<!doctype html><html><head>
      <meta name="twitter:image" content="https://cdn.example.com/t.png">
    </head><body></body></html>`;
    await expect(extractNoLogo(pageUrl, html)).resolves.toMatchObject({
      image: "https://cdn.example.com/t.png",
    });
  });

  it("resolves relative image/logo URLs against the page URL", async () => {
    const html = `<!doctype html><html><head>
      <meta property="og:image" content="/img/x.png">
      <link rel="icon" href="/img/icon.png">
    </head><body></body></html>`;
    await expect(extract(pageUrl, html)).resolves.toEqual({
      description: null,
      image: "https://example.com/img/x.png",
      logo: "https://example.com/img/icon.png",
      title: null,
    });
  });

  it("maps empty markup values to null", async () => {
    const html = `<!doctype html><html><head>
      <meta property="og:title" content="">
      <meta property="og:description" content="   ">
    </head><body></body></html>`;
    await expect(extractNoLogo(pageUrl, html)).resolves.toEqual({
      description: null,
      image: null,
      logo: null,
      title: null,
    });
  });

  it("returns EMPTY for garbage HTML (never throws)", async () => {
    const html =
      "<html><body>plain text only, no metadata at all</body></html>";
    await expect(extractNoLogo(pageUrl, html)).resolves.toEqual({
      description: null,
      image: null,
      logo: null,
      title: null,
    });
  });

  it("prefers svg and high-res png/apple-touch-icon over 16x16 ico and skips mask-icon", async () => {
    const svgHtml = `<!doctype html><html><head>
      <link rel="mask-icon" href="/safari-pinned.svg" color="#000">
      <link rel="icon" sizes="16x16" href="/favicon.ico">
      <link rel="icon" type="image/svg+xml" href="/favicon.svg">
    </head><body></body></html>`;
    await expect(extract(pageUrl, svgHtml)).resolves.toMatchObject({
      logo: "https://example.com/favicon.svg",
    });

    const appleHtml = `<!doctype html><html><head>
      <link rel="icon" sizes="32x32" href="/favicon-32.png">
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
    </head><body></body></html>`;
    await expect(extract(pageUrl, appleHtml)).resolves.toMatchObject({
      logo: "https://example.com/apple-touch-icon.png",
    });

    const maskOnlyHtml = `<!doctype html><html><head>
      <link rel="mask-icon" href="/safari-pinned.svg" color="#000">
      <link rel="icon" href="/favicon.ico">
    </head><body></body></html>`;
    await expect(extract(pageUrl, maskOnlyHtml)).resolves.toMatchObject({
      logo: "https://example.com/favicon.ico",
    });

    const queryExtHtml = `<!doctype html><html><head>
      <link rel="icon" href="/favicon.ico?v=1">
      <link rel="icon" href="/brand.png?v=2#frag">
    </head><body></body></html>`;
    await expect(extract(pageUrl, queryExtHtml)).resolves.toMatchObject({
      logo: "https://example.com/brand.png?v=2#frag",
    });
  });
});

describe("metadataForUrl", () => {
  const NOW = 1_700_000_000_000;

  it("caches rich-eligible URLs even when enrichment yields null (no API hammer loop)", async () => {
    const cache = new Map<string, PageMetadataRow>();
    const sql = {
      pageMetadataGet: (url: string) =>
        Effect.sync(() => cache.get(url) ?? null),
      pageMetadataSet: (url: string, meta: PageMetadata, nowMs: number) =>
        Effect.sync(() => {
          cache.set(url, {
            description: meta.description,
            fetchedAt: nowMs,
            image: meta.image,
            logo: meta.logo,
            ...(meta.rich === undefined ? {} : { rich: meta.rich }),
            title: meta.title,
          });
        }),
    };
    let fetchCalls = 0;
    const loader = metadataForUrl({ runPromise: Effect.runPromise }, sql, {
      enrich: ({ base }) => Promise.resolve(base),
      extract: () =>
        Promise.resolve({
          description: null,
          image: null,
          logo: null,
          title: "Private Repo",
        }),
      fetchHtml: () => {
        fetchCalls += 1;
        return Promise.resolve(
          "<html><head><title>Private Repo</title></head></html>"
        );
      },
      now: () => NOW,
    });

    const url = "https://github.com/org/private-repo";
    const first = await loader(url);
    const second = await loader(url);
    expect(first?.title).toBe("Private Repo");
    expect(second?.title).toBe("Private Repo");
    expect(second?.rich).toBeUndefined();
    expect(fetchCalls).toBe(1);
  });

  it("returns already-computed metadata without double-fetching when SQLite write fails", async () => {
    const sql = {
      pageMetadataGet: () => Effect.sync(() => null),
      pageMetadataSet: () =>
        Effect.fail(
          new SqlError({ cause: "disk full", message: "write failed" })
        ),
    };
    let fetchCalls = 0;
    const loader = metadataForUrl({ runPromise: Effect.runPromise }, sql, {
      enrich: ({ base }) => Promise.resolve(base),
      extract: () =>
        Promise.resolve({
          description: "Desc",
          image: null,
          logo: null,
          title: "Article",
        }),
      fetchHtml: () => {
        fetchCalls += 1;
        return Promise.resolve(
          "<html><head><title>Article</title></head></html>"
        );
      },
      now: () => NOW,
    });

    const result = await loader("https://example.com/article");
    expect(result).toEqual({
      description: "Desc",
      image: null,
      logo: null,
      title: "Article",
    });
    expect(fetchCalls).toBe(1);
  });
});
