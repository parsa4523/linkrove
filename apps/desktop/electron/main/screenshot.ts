// Hidden-window page screenshots for the cover fallback: one window for the
// app's lifetime, asks serialized on a promise chain, results are typed
// values (the screenshot promise never rejects).
import { setTimeout as setTimeoutPromise } from "node:timers/promises";

import { BrowserWindow, session } from "electron";

import { COVER_BYTE_CAP } from "./capture-manager";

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

export interface ScreenshotterDeps {
  readonly loadTimeoutMs: number;
  readonly settleDelayMs: number;
}

const JPEG_QUALITY = 80;
const JPEG_RETRY_QUALITY = 60;
// The OG band: the fallback leg converges on the 1200x630 card default.
const WINDOW_HEIGHT = 630;
const WINDOW_WIDTH = 1200;

const delay = async (ms: number): Promise<void> => {
  await setTimeoutPromise(ms);
};

export const makeScreenshotter = (deps: ScreenshotterDeps): Screenshotter => {
  const { loadTimeoutMs, settleDelayMs } = deps;
  let win: BrowserWindow | null = null;
  let crash: string | null = null;
  // One chain: the boot storm asks many pages at once and they must queue on
  // the single hidden window; a failing page must not wedge the queue.
  let chain: Promise<void> = Promise.resolve();

  const ensureWindow = (): BrowserWindow => {
    if (win !== null && !win.isDestroyed()) {
      return win;
    }
    const created = new BrowserWindow({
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
        session: session.fromPartition("screenshot"),
      },
      width: WINDOW_WIDTH,
    });
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => {
      // loadURL never fires this; any in-page navigation is off-target.
      event.preventDefault();
    });
    created.webContents.on("render-process-gone", (_event, details) => {
      crash = details.reason;
    });
    win = created;
    return created;
  };

  const shoot = async (pageUrl: string): Promise<ScreenshotResult> => {
    crash = null;
    const target = ensureWindow();
    const outcome = await Promise.race([
      target.loadURL(pageUrl).then((): "loaded" => "loaded"),
      delay(loadTimeoutMs).then((): "timeout" => "timeout"),
    ]).catch((): "unreachable" => "unreachable");
    if (outcome !== "loaded") {
      return { _tag: outcome };
    }
    await delay(settleDelayMs);
    if (crash !== null) {
      return { _tag: "unreachable" };
    }
    try {
      const image = await target.webContents.capturePage();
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
    }
  };

  return {
    close: () => {
      if (win !== null && !win.isDestroyed()) {
        win.destroy();
      }
      win = null;
    },
    screenshot: (pageUrl) => {
      const run = (async () => {
        await chain;
        return shoot(pageUrl);
      })();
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
