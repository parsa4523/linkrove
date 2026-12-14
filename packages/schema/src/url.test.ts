import { describe, expect, it } from "vitest";

import { normalizeUrl } from "./url.ts";

describe("normalizeUrl", () => {
  it("normalizes root paths consistently with or without a trailing slash", () => {
    expect(normalizeUrl("https://example.com")).toBe("https://example.com");
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com");
    expect(normalizeUrl("HTTPS://EXAMPLE.COM:443/")).toBe(
      "https://example.com"
    );
    expect(normalizeUrl("http://example.com:80/")).toBe("http://example.com");
    expect(normalizeUrl("https://example.com/?utm_source=x")).toBe(
      "https://example.com"
    );
    expect(normalizeUrl("https://example.com/?")).toBe("https://example.com");
  });

  it("keeps non-default ports, subpaths, hashes, and non-tracking query params", () => {
    expect(normalizeUrl("https://example.com:8443/")).toBe(
      "https://example.com:8443"
    );
    expect(normalizeUrl("https://example.com/docs/")).toBe(
      "https://example.com/docs/"
    );
    expect(normalizeUrl("https://example.com/a#section")).toBe(
      "https://example.com/a#section"
    );
    expect(normalizeUrl("https://example.com#top")).toBe(
      normalizeUrl("https://example.com/#top")
    );
    expect(normalizeUrl("https://example.com?a=1")).toBe(
      normalizeUrl("https://example.com/?a=1")
    );
  });

  it("drops tracking params and sorts remaining params by (key, value)", () => {
    expect(
      normalizeUrl(
        "https://example.com/page?utm_source=x&b=2&fbclid=abc&a=1&gclid=zzz&ref_src=tw"
      )
    ).toBe("https://example.com/page?a=1&b=2");

    const first = normalizeUrl("https://example.com/search?tag=z&tag=a&tag=m");
    const second = normalizeUrl("https://example.com/search?tag=m&tag=z&tag=a");
    expect(first).toBe("https://example.com/search?tag=a&tag=m&tag=z");
    expect(first).toBe(second);
  });

  it("leaves non-hierarchical schemes untouched without mangling query-like syntax", () => {
    // oxlint-disable-next-line eslint/no-script-url -- testing bookmarklet URL normalization
    const bookmarklet = "javascript:alert(a?1:2)";
    expect(normalizeUrl(bookmarklet)).toBe(bookmarklet);
    // oxlint-disable-next-line eslint/no-script-url -- testing uppercase bookmarklet scheme
    expect(normalizeUrl("JAVASCRIPT:alert(a?1:2)")).toBe(bookmarklet);

    const dataUri = "data:text/html,<h1>hello?utm_source=1&b=2</h1>";
    expect(normalizeUrl(dataUri)).toBe(dataUri);

    const mailto = "mailto:user@example.com?subject=Hi&body=Test";
    expect(normalizeUrl(mailto)).toBe(mailto);
  });

  it("trims and lowercases unparseable strings", () => {
    expect(normalizeUrl("  Not A URL  ")).toBe("not a url");
  });
});
