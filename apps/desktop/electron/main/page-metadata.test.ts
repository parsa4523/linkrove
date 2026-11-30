// Page-metadata extraction tests: inline HTML fixtures, no network - the
// logo-favicon resolver is stubbed (the real one validates candidates with
// live fetches; see page-metadata.ts).
import { describe, expect, it } from "vitest";

import { createExtractPageMetadata, isWebUrl } from "./page-metadata";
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
  });
});
