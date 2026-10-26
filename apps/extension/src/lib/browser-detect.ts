import type { Browser } from "@bookmark/extension-protocol";

const EDGE_PATTERN = /edg(?:a|ios|e)?\//u;
const FIREFOX_PATTERN = /firefox|fxios|seamonkey/u;
const OPERA_PATTERN = /(?:opr|opera)\//u;
const VIVALDI_PATTERN = /vivaldi/u;

/** Best-effort browser detection from the user agent string. */
export const detectBrowser = (userAgent: string): Browser => {
  if (FIREFOX_PATTERN.test(userAgent)) {
    return "firefox";
  }
  if (EDGE_PATTERN.test(userAgent)) {
    return "edge";
  }
  if (OPERA_PATTERN.test(userAgent)) {
    return "chromium";
  }
  if (VIVALDI_PATTERN.test(userAgent)) {
    return "vivaldi";
  }
  return "chrome";
};
