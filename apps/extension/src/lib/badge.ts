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

const COLOR_DEGRADED = "#f59e0b";
const COLOR_UNPAIRED = "#dc2626";

const noop = (): Promise<void> => Promise.resolve();

/**
 * Resolves the action API (`browser.action`), returning null on browsers that
 * do not expose it (older Firefox MV2 background pages).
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
  degraded: (batchCount: number) => Promise<void>;
  unpaired: () => Promise<void>;
}

export const createBadge = (api: BadgeApi | null): Badge => {
  if (api === null) {
    return { clear: noop, degraded: noop, unpaired: noop };
  }
  const setText = async (text: string, color?: string): Promise<void> => {
    if (color !== undefined) {
      await api.setBadgeBackgroundColor({ color });
    }
    await api.setBadgeText({ text });
  };
  return {
    clear: (): Promise<void> => setText(""),
    degraded: (batchCount: number): Promise<void> =>
      setText(String(Math.min(batchCount, 99)), COLOR_DEGRADED),
    unpaired: (): Promise<void> => setText("!", COLOR_UNPAIRED),
  };
};
