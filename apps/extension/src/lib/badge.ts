import { browser } from "wxt/browser";

interface BadgeColorDetails {
  color?: string;
}

interface BadgeTextDetails {
  text: string;
}

interface BadgeApi {
  setBadgeBackgroundColor: (details: BadgeColorDetails) => Promise<void>;
  setBadgeText: (details: BadgeTextDetails) => Promise<void>;
}

const COLOR_PAUSED = "#f59e0b";

const noop = (): Promise<void> => Promise.resolve();

/**
 * Resolves the action API (`browser.action`), returning null on browsers that
 * do not expose it.
 */
export const findBadgeApi = (): BadgeApi | null => {
  const candidate: unknown = browser.action;
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  if (
    !("setBadgeText" in candidate && "setBadgeBackgroundColor" in candidate)
  ) {
    return null;
  }
  return candidate as BadgeApi;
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
