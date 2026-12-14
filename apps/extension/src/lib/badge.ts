import { browser } from "wxt/browser";

interface BadgeColorDetails {
  color?: string;
}

interface BadgeTextDetails {
  text: string;
}

export interface BadgeApi {
  setBadgeBackgroundColor: (details: BadgeColorDetails) => Promise<void>;
  setBadgeText: (details: BadgeTextDetails) => Promise<void>;
}

export interface BrowserBadgeHost {
  readonly action?: unknown;
  readonly browserAction?: unknown;
}

const COLOR_PAUSED = "#f59e0b";

const noop = (): Promise<void> => Promise.resolve();

const isBadgeApi = (candidate: unknown): candidate is BadgeApi =>
  typeof candidate === "object" &&
  candidate !== null &&
  "setBadgeText" in candidate &&
  "setBadgeBackgroundColor" in candidate;

/**
 * Resolves the action API (`browser.action` in MV3, falling back to
 * `browser.browserAction` in Firefox MV2), returning null when unavailable.
 */
export const findBadgeApi = (
  host: BrowserBadgeHost = browser as BrowserBadgeHost
): BadgeApi | null => {
  if (isBadgeApi(host.action)) {
    return host.action;
  }
  if (isBadgeApi(host.browserAction)) {
    return host.browserAction;
  }
  return null;
};

export interface Badge {
  clear: () => Promise<void>;
  paused: () => Promise<void>;
}

export const createBadge = (api: BadgeApi | null): Badge => {
  if (api === null) {
    return { clear: noop, paused: noop };
  }
  const setText = async (text: string, color?: string): Promise<void> => {
    if (color !== undefined) {
      await api.setBadgeBackgroundColor({ color });
    }
    await api.setBadgeText({ text });
  };
  return {
    clear: (): Promise<void> => setText(""),
    paused: (): Promise<void> => setText("II", COLOR_PAUSED),
  };
};
