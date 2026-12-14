// Unit tests for makeScreenshotter: SSRF validation, permission & webRequest
// blocking, deduplication, timeout cleanup, render-process-gone recovery,
// about:blank + session cleanup, and shutdown bail-out.
import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import type { DnsLookup } from "./safe-fetch";
import { makeScreenshotter } from "./screenshot";
import type {
  ScreenshotImageLike,
  ScreenshotSessionLike,
  ScreenshotWindowLike,
} from "./screenshot";

const publicLookup: DnsLookup = () =>
  Promise.resolve([{ address: "93.184.216.34", family: 4 }]);

const makeFakeSession = () => {
  let clearedCache = 0;
  let clearedStorage = 0;
  let permCheck: (() => boolean) | null = null;
  let permReq:
    | ((wc: unknown, perm: string, cb: (granted: boolean) => void) => void)
    | null = null;
  let beforeRequest:
    | ((
        details: { readonly url: string },
        cb: (response: { readonly cancel?: boolean }) => void
      ) => void)
    | null = null;

  const session: ScreenshotSessionLike = {
    clearCache: () => {
      clearedCache += 1;
      return Promise.resolve();
    },
    clearStorageData: () => {
      clearedStorage += 1;
      return Promise.resolve();
    },
    setPermissionCheckHandler: (handler) => {
      permCheck = handler;
    },
    setPermissionRequestHandler: (handler) => {
      permReq = handler;
    },
    webRequest: {
      onBeforeRequest: (listener) => {
        beforeRequest = listener;
      },
    },
  };

  return {
    getBeforeRequest: () => beforeRequest,
    getClearedCache: () => clearedCache,
    getClearedStorage: () => clearedStorage,
    getPermCheck: () => permCheck,
    getPermReq: () => permReq,
    session,
  };
};

const makeFakeWindow = (options?: {
  readonly capturePage?: () => Promise<ScreenshotImageLike>;
  readonly loadURL?: (url: string) => Promise<void>;
}) => {
  let destroyed = false;
  let muted = false;
  let stopped = 0;
  const loadedUrls: string[] = [];
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();

  const defaultImage: ScreenshotImageLike = {
    getSize: () => ({ height: 630, width: 1200 }),
    toJPEG: () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
  };

  const window: ScreenshotWindowLike = {
    destroy: () => {
      destroyed = true;
    },
    isDestroyed: () => destroyed,
    loadURL: (url) => {
      loadedUrls.push(url);
      if (url === "about:blank") {
        return Promise.resolve();
      }
      return options?.loadURL ? options.loadURL(url) : Promise.resolve();
    },
    webContents: {
      capturePage: () =>
        options?.capturePage
          ? options.capturePage()
          : Promise.resolve(defaultImage),
      on: (event, listener) => {
        const list = listeners.get(event) ?? [];
        list.push(listener);
        listeners.set(event, list);
      },
      setAudioMuted: (value) => {
        muted = value;
      },
      setWindowOpenHandler: () => {},
      stop: () => {
        stopped += 1;
      },
    },
  };

  const emit = (event: string, ...args: unknown[]): void => {
    for (const listener of listeners.get(event) ?? []) {
      listener(...args);
    }
  };

  return {
    emit,
    getMuted: () => muted,
    getStopped: () => stopped,
    loadedUrls,
    window,
  };
};

describe("makeScreenshotter", () => {
  it("blocks SSRF private/loopback URLs before creating a window", async () => {
    let created = 0;
    const fakeSession = makeFakeSession();
    const screenshotter = makeScreenshotter({
      createWindow: () => {
        created += 1;
        return makeFakeWindow().window;
      },
      getSession: () => fakeSession.session,
      loadTimeoutMs: 500,
      lookup: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
      settleDelayMs: 0,
    });

    const loopback = await screenshotter.screenshot("http://127.0.0.1:49872/");
    const rebind = await screenshotter.screenshot("https://internal.example/");
    const fileUrl = await screenshotter.screenshot("file:///etc/passwd");
    expect(loopback).toEqual({ _tag: "unreachable" });
    expect(rebind).toEqual({ _tag: "unreachable" });
    expect(fileUrl).toEqual({ _tag: "unreachable" });
    expect(created).toBe(0);
  });

  it("hardens session permissions/webRequest, mutes audio, resets to about:blank and clears session", async () => {
    const fakeSession = makeFakeSession();
    const fakeWin = makeFakeWindow();
    const screenshotter = makeScreenshotter({
      createWindow: () => fakeWin.window,
      getSession: () => fakeSession.session,
      loadTimeoutMs: 500,
      lookup: publicLookup,
      settleDelayMs: 0,
    });

    const result = await screenshotter.screenshot("https://example.com/page");
    expect(result._tag).toBe("ok");
    expect(fakeWin.getMuted()).toBe(true);
    expect(fakeWin.loadedUrls).toEqual([
      "https://example.com/page",
      "about:blank",
    ]);
    expect(fakeSession.getClearedStorage()).toBe(1);
    expect(fakeSession.getClearedCache()).toBe(1);

    // Permission handlers deny everything.
    expect(fakeSession.getPermCheck()?.()).toBe(false);
    let granted: boolean | null = null;
    fakeSession.getPermReq()?.(null, "media", (allow) => {
      granted = allow;
    });
    expect(granted).toBe(false);

    // webRequest blocks non-http(s) and private hosts, allows public & about:blank.
    const checkRequest = (url: string): boolean | undefined => {
      let cancel: boolean | undefined;
      fakeSession.getBeforeRequest()?.({ url }, (resp) => {
        ({ cancel } = resp);
      });
      return cancel;
    };
    expect(checkRequest("https://example.com/img.png")).toBe(false);
    expect(checkRequest("about:blank")).toBe(false);
    expect(checkRequest("http://127.0.0.1/secret")).toBe(true);
    expect(checkRequest("http://169.254.169.254/latest")).toBe(true);
    expect(checkRequest("file:///etc/passwd")).toBe(true);
    expect(checkRequest("capture://b/abc.png")).toBe(true);

    // will-prevent-unload and unsafe will-redirect call preventDefault.
    let unloadPrevented = false;
    fakeWin.emit("will-prevent-unload", {
      preventDefault: () => {
        unloadPrevented = true;
      },
    });
    expect(unloadPrevented).toBe(true);

    let redirectPrevented = false;
    fakeWin.emit(
      "will-redirect",
      {
        preventDefault: () => {
          redirectPrevented = true;
        },
      },
      "http://localhost:8080/admin"
    );
    expect(redirectPrevented).toBe(true);
  });

  it("deduplicates concurrent requests for the same URL", async () => {
    const fakeSession = makeFakeSession();
    let loads = 0;
    const fakeWin = makeFakeWindow({
      loadURL: async () => {
        loads += 1;
        await sleep(15);
      },
    });
    const screenshotter = makeScreenshotter({
      createWindow: () => fakeWin.window,
      getSession: () => fakeSession.session,
      loadTimeoutMs: 500,
      lookup: publicLookup,
      settleDelayMs: 0,
    });

    const [a, b] = await Promise.all([
      screenshotter.screenshot("https://example.com/same"),
      screenshotter.screenshot("https://example.com/same"),
    ]);
    expect(a).toEqual(b);
    expect(loads).toBe(1);
  });

  it("recovers after render-process-gone by destroying and recreating window on next shot", async () => {
    const fakeSession = makeFakeSession();
    const windows: ReturnType<typeof makeFakeWindow>[] = [];
    const screenshotter = makeScreenshotter({
      createWindow: () => {
        const idx = windows.length;
        const next = makeFakeWindow({
          loadURL: () => {
            if (idx === 0) {
              next.emit("render-process-gone");
            }
            return Promise.resolve();
          },
        });
        windows.push(next);
        return next.window;
      },
      getSession: () => fakeSession.session,
      loadTimeoutMs: 500,
      lookup: publicLookup,
      settleDelayMs: 0,
    });

    const first = await screenshotter.screenshot("https://example.com/crash");
    expect(first).toEqual({ _tag: "unreachable" });
    expect(windows[0]?.window.isDestroyed()).toBe(true);

    const second = await screenshotter.screenshot("https://example.com/ok");
    expect(second._tag).toBe("ok");
    expect(windows).toHaveLength(2);
  });

  it("stops loadURL on timeout and times out hung capturePage without unhandled rejections", async () => {
    const fakeSession = makeFakeSession();
    const loadDeferred = Promise.withResolvers<undefined>();
    const fakeWin = makeFakeWindow({
      loadURL: async () => {
        await loadDeferred.promise;
      },
    });
    const screenshotter = makeScreenshotter({
      createWindow: () => fakeWin.window,
      getSession: () => fakeSession.session,
      loadTimeoutMs: 20,
      lookup: publicLookup,
      settleDelayMs: 0,
    });

    const timedOut = await screenshotter.screenshot("https://example.com/hang");
    expect(timedOut).toEqual({ _tag: "timeout" });
    expect(fakeWin.getStopped()).toBeGreaterThanOrEqual(1);
    // Simulate ERR_ABORTED arriving after stop(); must not trigger unhandled rejection.
    loadDeferred.reject(new Error("ERR_ABORTED"));

    const neverResolves = Promise.withResolvers<ScreenshotImageLike>();
    const hungCaptureWin = makeFakeWindow({
      capturePage: () => neverResolves.promise,
    });
    const captureTimeoutShot = makeScreenshotter({
      captureTimeoutMs: 20,
      createWindow: () => hungCaptureWin.window,
      getSession: () => fakeSession.session,
      loadTimeoutMs: 500,
      lookup: publicLookup,
      settleDelayMs: 0,
    });
    const captureTimedOut = await captureTimeoutShot.screenshot(
      "https://example.com/hung-capture"
    );
    expect(captureTimedOut).toEqual({ _tag: "timeout" });
  });

  it("does not create zombie windows for queued tasks after close()", async () => {
    const fakeSession = makeFakeSession();
    let created = 0;
    const firstLoad = Promise.withResolvers<null>();
    const screenshotter = makeScreenshotter({
      createWindow: () => {
        created += 1;
        return makeFakeWindow({
          loadURL: async () => {
            await firstLoad.promise;
          },
        }).window;
      },
      getSession: () => fakeSession.session,
      loadTimeoutMs: 500,
      lookup: publicLookup,
      settleDelayMs: 0,
    });

    const first = screenshotter.screenshot("https://example.com/1");
    const queued = screenshotter.screenshot("https://example.com/2");
    await sleep(10);
    screenshotter.close();
    firstLoad.resolve(null);

    expect(await first).toEqual({ _tag: "unreachable" });
    expect(await queued).toEqual({ _tag: "unreachable" });
    expect(created).toBe(1);
  });
});
