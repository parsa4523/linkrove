import { describe, expect, it } from "vitest";

import { detectBrowser } from "./browser-detect.ts";

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const EDGE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const FIREFOX_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0";
const OPERA_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/114.0.0.0";
const VIVALDI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Vivaldi/7.0.3495.10";
const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

describe("detectBrowser", () => {
  it("detects Chrome from a real desktop UA", () => {
    expect(detectBrowser(CHROME_UA, {})).toBe("chrome");
  });

  it("detects Edge case-insensitively from Edg/ token", () => {
    expect(detectBrowser(EDGE_UA, {})).toBe("edge");
    expect(
      detectBrowser(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 EdgiOS/131.0.0.0 Safari/605.1.15",
        {}
      )
    ).toBe("edge");
  });

  it("detects Firefox case-insensitively from Firefox/ and FxiOS/ tokens", () => {
    expect(detectBrowser(FIREFOX_UA, {})).toBe("firefox");
    expect(
      detectBrowser(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
        {}
      )
    ).toBe("firefox");
  });

  it("detects Opera as chromium case-insensitively", () => {
    expect(detectBrowser(OPERA_UA, {})).toBe("chromium");
  });

  it("detects Vivaldi case-insensitively", () => {
    expect(detectBrowser(VIVALDI_UA, {})).toBe("vivaldi");
  });

  it("detects Brave via navigator.brave even with a Chrome UA", () => {
    expect(
      detectBrowser(CHROME_UA, {
        brave: { isBrave: (): Promise<boolean> => Promise.resolve(true) },
      })
    ).toBe("brave");
  });

  it("detects Safari without misclassifying Chrome-family browsers", () => {
    expect(detectBrowser(SAFARI_UA, {})).toBe("safari");
    expect(detectBrowser(CHROME_UA, {})).toBe("chrome");
  });

  it("falls back to chrome for unknown or empty user agents", () => {
    expect(detectBrowser("", {})).toBe("chrome");
    expect(detectBrowser("CustomAgent/1.0", {})).toBe("chrome");
  });
});
