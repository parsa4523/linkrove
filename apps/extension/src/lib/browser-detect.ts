import type { Browser } from "@linkrove/extension-protocol";

export interface BrowserNavigatorLike {
  readonly brave?: unknown;
}

const BRAVE_PATTERN = /brave\//iu;
const CHROME_PATTERN = /(?:chrome|crios|chromium)\//iu;
const EDGE_PATTERN = /edg(?:a|ios|e)?\//iu;
const FIREFOX_PATTERN = /firefox\/|fxios\/|seamonkey\//iu;
const OPERA_PATTERN = /(?:opr|opera)\//iu;
const SAFARI_PATTERN = /safari\//iu;
const VIVALDI_PATTERN = /vivaldi\//iu;

const hasBraveNavigator = (nav: BrowserNavigatorLike | undefined): boolean =>
  nav !== undefined && typeof nav.brave === "object" && nav.brave !== null;

const defaultNavigator = (): BrowserNavigatorLike | undefined =>
  typeof navigator === "object" && navigator !== null
    ? (navigator as BrowserNavigatorLike)
    : undefined;

/** Best-effort browser detection from the user agent string and navigator. */
export const detectBrowser = (
  userAgent: string,
  nav: BrowserNavigatorLike | undefined = defaultNavigator()
): Browser => {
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
  if (hasBraveNavigator(nav) || BRAVE_PATTERN.test(userAgent)) {
    return "brave";
  }
  if (SAFARI_PATTERN.test(userAgent) && !CHROME_PATTERN.test(userAgent)) {
    return "safari";
  }
  return "chrome";
};
