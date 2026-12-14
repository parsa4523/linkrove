import { describe, expect, it, vi } from "vitest";

import { createBadge, findBadgeApi } from "./badge.ts";

describe("findBadgeApi & createBadge", () => {
  it("prefers browser.action when present", async () => {
    const action = {
      setBadgeBackgroundColor: vi.fn<() => Promise<void>>(() =>
        Promise.resolve()
      ),
      setBadgeText: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    };
    const browserAction = {
      setBadgeBackgroundColor: vi.fn<() => Promise<void>>(() =>
        Promise.resolve()
      ),
      setBadgeText: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    };

    const badge = createBadge(findBadgeApi({ action, browserAction }));
    await badge.paused();
    expect(action.setBadgeText).toHaveBeenCalledWith({ text: "II" });
    expect(browserAction.setBadgeText).not.toHaveBeenCalled();
  });

  it("falls back to browser.browserAction for Firefox MV2 compatibility", async () => {
    const browserAction = {
      setBadgeBackgroundColor: vi.fn<() => Promise<void>>(() =>
        Promise.resolve()
      ),
      setBadgeText: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    };

    const api = findBadgeApi({ action: undefined, browserAction });
    expect(api).toBe(browserAction);

    const badge = createBadge(api);
    await badge.paused();
    expect(browserAction.setBadgeBackgroundColor).toHaveBeenCalledWith({
      color: "#f59e0b",
    });
    expect(browserAction.setBadgeText).toHaveBeenCalledWith({ text: "II" });

    await badge.clear();
    expect(browserAction.setBadgeText).toHaveBeenCalledWith({ text: "" });
  });

  it("returns null safely when neither API exists", async () => {
    const api = findBadgeApi({});
    expect(api).toBeNull();
    const badge = createBadge(api);
    await expect(badge.paused()).resolves.toBeUndefined();
    await expect(badge.clear()).resolves.toBeUndefined();
  });
});
