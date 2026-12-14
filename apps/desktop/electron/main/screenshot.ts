// Hidden-window page screenshots for the cover fallback: one window for the
// app's lifetime, asks serialized on a promise chain + deduped in-flight,
// SSRF-checked + isolated screenshot session, results are typed values
// (the screenshot promise never rejects).
import { setTimeout as setTimeoutPromise } from "node:timers/promises";

import { BrowserWindow, session } from "electron";

import { COVER_BYTE_CAP } from "./capture-manager";
import {
  assertSafeWebUrl,
  isBlockedHostnameSync,
  parseWebUrl,
} from "./safe-fetch";
import type { DnsLookup } from "./safe-fetch";

export type ScreenshotResult =
  | {
      readonly _tag: "ok";
      readonly bytes: Uint8Array;
      readonly height: number;
      readonly mime: "image/jpeg";
      readonly width: number;
    }
  | { readonly _tag: "oversized" }
  | { readonly _tag: "timeout" }
  | { readonly _tag: "unreachable" };

export interface Screenshotter {
  readonly close: () => void;
  readonly screenshot: (pageUrl: string) => Promise<ScreenshotResult>;
}

export interface ScreenshotImageLike {
  readonly getSize: () => { readonly height: number; readonly width: number };
  readonly toJPEG: (quality: number) => Uint8Array;
}

export interface ScreenshotWebContentsLike {
  readonly capturePage: () => Promise<ScreenshotImageLike>;
  readonly on: (event: string, listener: (...args: unknown[]) => void) => void;
  readonly setAudioMuted: (muted: boolean) => void;
  readonly setWindowOpenHandler: (
    handler: () => { readonly action: "deny" }
  ) => void;
  readonly stop: () => void;
}

export interface ScreenshotWindowLike {
  readonly destroy: () => void;
  readonly isDestroyed: () => boolean;
  readonly loadURL: (url: string) => Promise<void>;
  readonly webContents: ScreenshotWebContentsLike;
}

export interface ScreenshotSessionLike {
  readonly clearCache: () => Promise<void>;
  readonly clearStorageData: () => Promise<void>;
  readonly setPermissionCheckHandler: (handler: () => boolean) => void;
  readonly setPermissionRequestHandler: (
    handler: (
      webContents: unknown,
      permission: string,
      callback: (granted: boolean) => void
    ) => void
  ) => void;
  readonly webRequest: {
    readonly onBeforeRequest: (
      listener: (
        details: { readonly url: string },
        callback: (response: { readonly cancel?: boolean }) => void
      ) => void
    ) => void;
  };
}

export interface ScreenshotterDeps {
  readonly captureTimeoutMs?: number;
  readonly createWindow?: (
    shotSession: ScreenshotSessionLike
  ) => ScreenshotWindowLike;
  readonly getSession?: () => ScreenshotSessionLike;
  readonly loadTimeoutMs: number;
  readonly lookup?: DnsLookup;
  readonly settleDelayMs: number;
}

const DEFAULT_CAPTURE_TIMEOUT_MS = 10_000;
const CLEANUP_TIMEOUT_MS = 2000;
const JPEG_QUALITY = 80;
const JPEG_RETRY_QUALITY = 60;
// The OG band: the fallback leg converges on the 1200x630 card default.
const WINDOW_HEIGHT = 630;
const WINDOW_WIDTH = 1200;

const isAllowedNavigationUrl = (rawUrl: string): boolean => {
  if (rawUrl === "about:blank") {
    return true;
  }
  const parsed = parseWebUrl(rawUrl);
  if (parsed === null) {
    return false;
  }
  return !isBlockedHostnameSync(parsed.hostname);
};

const defaultGetSession = (): ScreenshotSessionLike =>
  session.fromPartition("screenshot") as unknown as ScreenshotSessionLike;

const defaultCreateWindow = (
  shotSession: ScreenshotSessionLike
): ScreenshotWindowLike =>
  new BrowserWindow({
    height: WINDOW_HEIGHT,
    // Top-level option: offscreen windows only paint with this on —
    // capturePage needs it (webPreferences has no such key).
    paintWhenInitiallyHidden: true,
    show: false,
    useContentSize: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Non-persistent partition: shot pages never touch app session state.
      session: shotSession as unknown as Electron.Session,
    },
    width: WINDOW_WIDTH,
  }) as unknown as ScreenshotWindowLike;

const abortableDelay = async (
  ms: number,
  signal: AbortSignal
): Promise<boolean> => {
  if (ms <= 0) {
    return !signal.aborted;
  }
  try {
    await setTimeoutPromise(ms, undefined, { signal });
    return true;
  } catch {
    return false;
  }
};

const runBestEffort = async (promise: Promise<unknown>): Promise<void> => {
  try {
    await promise;
  } catch {
    // Best-effort cleanup; failures must not surface as unhandled rejections.
  }
};

const raceWithTimeout = async <T>(
  work: Promise<T>,
  timeoutMs: number
): Promise<
  { readonly _tag: "ok"; readonly value: T } | { readonly _tag: "timeout" }
> => {
  const controller = new AbortController();
  const runWork = async (): Promise<{
    readonly _tag: "ok";
    readonly value: T;
  }> => ({ _tag: "ok", value: await work });
  const runTimer = async (): Promise<{ readonly _tag: "timeout" }> => {
    await abortableDelay(timeoutMs, controller.signal);
    return { _tag: "timeout" };
  };
  try {
    return await Promise.race([runWork(), runTimer()]);
  } finally {
    controller.abort();
  }
};

export const makeScreenshotter = (deps: ScreenshotterDeps): Screenshotter => {
  const {
    captureTimeoutMs = DEFAULT_CAPTURE_TIMEOUT_MS,
    createWindow = defaultCreateWindow,
    getSession = defaultGetSession,
    loadTimeoutMs,
    lookup,
    settleDelayMs,
  } = deps;

  let win: ScreenshotWindowLike | null = null;
  let configuredSession: ScreenshotSessionLike | null = null;
  let closed = false;
  let activeShotCrashHandler: (() => void) | null = null;
  const inFlight = new Map<string, Promise<ScreenshotResult>>();
  // One chain: the boot storm asks many pages at once and they must queue on
  // the single hidden window; a failing page must not wedge the queue.
  let chain: Promise<void> = Promise.resolve();

  const ensureSession = (): ScreenshotSessionLike => {
    if (configuredSession !== null) {
      return configuredSession;
    }
    const shotSession = getSession();
    shotSession.setPermissionRequestHandler((_wc, _permission, respond) => {
      respond(false);
    });
    shotSession.setPermissionCheckHandler(() => false);
    shotSession.webRequest.onBeforeRequest((details, respond) => {
      respond({ cancel: !isAllowedNavigationUrl(details.url) });
    });
    configuredSession = shotSession;
    return shotSession;
  };

  const ensureWindow = (): ScreenshotWindowLike | null => {
    if (closed) {
      return null;
    }
    if (win !== null && !win.isDestroyed()) {
      return win;
    }
    const shotSession = ensureSession();
    const created = createWindow(shotSession);
    created.webContents.setAudioMuted(true);
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (rawEvent) => {
      // loadURL never fires this; any in-page navigation is off-target.
      const event = rawEvent as { readonly preventDefault?: () => void };
      event.preventDefault?.();
    });
    created.webContents.on("will-redirect", (rawEvent, rawUrl) => {
      if (typeof rawUrl !== "string" || !isAllowedNavigationUrl(rawUrl)) {
        const event = rawEvent as { readonly preventDefault?: () => void };
        event.preventDefault?.();
      }
    });
    created.webContents.on("will-prevent-unload", (rawEvent) => {
      const event = rawEvent as { readonly preventDefault?: () => void };
      event.preventDefault?.();
    });
    created.webContents.on("render-process-gone", () => {
      if (win === created) {
        win = null;
      }
      if (!created.isDestroyed()) {
        created.destroy();
      }
      activeShotCrashHandler?.();
    });
    win = created;
    return created;
  };

  const resetAfterShot = async (
    shotSession: ScreenshotSessionLike
  ): Promise<void> => {
    if (!closed && win !== null && !win.isDestroyed()) {
      try {
        win.webContents.stop();
      } catch {
        // Ignore stop errors if the renderer already exited.
      }
      const blankLoad = win.loadURL("about:blank");
      void runBestEffort(blankLoad);
      await runBestEffort(raceWithTimeout(blankLoad, CLEANUP_TIMEOUT_MS));
    }
    await Promise.all([
      runBestEffort(shotSession.clearStorageData()),
      runBestEffort(shotSession.clearCache()),
    ]);
  };

  const shoot = async (pageUrl: string): Promise<ScreenshotResult> => {
    if (closed) {
      return { _tag: "unreachable" };
    }
    const checked = await assertSafeWebUrl(pageUrl, { lookup });
    if (checked._tag !== "ok" || closed) {
      return { _tag: "unreachable" };
    }
    const target = ensureWindow();
    if (target === null) {
      return { _tag: "unreachable" };
    }
    const shotSession = ensureSession();

    let shotCrashed = false;
    activeShotCrashHandler = () => {
      shotCrashed = true;
    };

    const loadAbort = new AbortController();
    const settleAbort = new AbortController();
    try {
      const loadPromise = target.loadURL(checked.url.toString());
      // Attach rejection handler so stop() / ERR_ABORTED never leaks unhandled.
      void runBestEffort(loadPromise);

      const awaitLoad = async (): Promise<"loaded" | "unreachable"> => {
        try {
          await loadPromise;
          return "loaded";
        } catch {
          return "unreachable";
        }
      };
      const awaitLoadTimeout = async (): Promise<"timeout"> => {
        await abortableDelay(loadTimeoutMs, loadAbort.signal);
        return "timeout";
      };

      const outcome = await Promise.race([awaitLoad(), awaitLoadTimeout()]);
      loadAbort.abort();

      if (outcome !== "loaded") {
        if (outcome === "timeout" && !target.isDestroyed()) {
          target.webContents.stop();
        }
        return { _tag: outcome };
      }

      if (closed || shotCrashed || target.isDestroyed()) {
        return { _tag: "unreachable" };
      }

      await abortableDelay(settleDelayMs, settleAbort.signal);
      if (closed || shotCrashed || target.isDestroyed()) {
        return { _tag: "unreachable" };
      }

      const capturePromise = target.webContents.capturePage();
      void runBestEffort(capturePromise);
      const captured = await raceWithTimeout(capturePromise, captureTimeoutMs);
      if (captured._tag === "timeout") {
        return { _tag: "timeout" };
      }
      if (closed || shotCrashed) {
        return { _tag: "unreachable" };
      }
      const image = captured.value;
      // Real pixels (Retina reports 2x logical); only the ratio survives.
      const size = image.getSize();
      let jpeg = image.toJPEG(JPEG_QUALITY);
      if (jpeg.byteLength > COVER_BYTE_CAP) {
        jpeg = image.toJPEG(JPEG_RETRY_QUALITY);
      }
      if (jpeg.byteLength > COVER_BYTE_CAP) {
        return { _tag: "oversized" };
      }
      return {
        _tag: "ok",
        bytes: jpeg,
        height: size.height,
        mime: "image/jpeg",
        width: size.width,
      };
    } catch {
      return { _tag: "unreachable" };
    } finally {
      loadAbort.abort();
      settleAbort.abort();
      activeShotCrashHandler = null;
      await resetAfterShot(shotSession);
    }
  };

  return {
    close: () => {
      closed = true;
      if (win !== null && !win.isDestroyed()) {
        win.destroy();
      }
      win = null;
    },
    screenshot: (pageUrl) => {
      if (closed) {
        return Promise.resolve({ _tag: "unreachable" });
      }
      const pending = inFlight.get(pageUrl);
      if (pending !== undefined) {
        return pending;
      }
      const run = (async (): Promise<ScreenshotResult> => {
        try {
          await chain;
          if (closed) {
            return { _tag: "unreachable" };
          }
          return await shoot(pageUrl);
        } finally {
          inFlight.delete(pageUrl);
        }
      })();
      inFlight.set(pageUrl, run);
      chain = (async () => {
        try {
          await run;
        } catch {
          // shoot returns typed values; a throw here must not poison the chain.
        }
      })();
      return run;
    },
  };
};
