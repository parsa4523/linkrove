import os from "node:os";
import path from "node:path";

import { installEvoluNodePolyfills } from "@bookmark/schema/polyfill";
import { makeAppLive } from "@bookmark/server-core/layers";
import { ManagedRuntime } from "effect";
import { app, dialog, protocol } from "electron";

import { bootstrap, showMainWindow } from "./lifecycle";

// Must run before app ready: without `standard: true` Chromium does not
// split host/path on capture:// URLs and the ref shape is dubious.
protocol.registerSchemesAsPrivileged([
  {
    privileges: {
      secure: true,
      standard: true,
      stream: true,
      supportFetchAPI: true,
    },
    scheme: "capture",
  },
]);

const __dirname = import.meta.dirname;

// The built directory structure
//
// ├─┬ dist-electron
// │ ├─┬ main
// │ │ └── index.js    > Electron-Main
// │ └─┬ preload
// │   └── index.mjs   > Preload-Scripts
// ├─┬ dist
// │ └── index.html    > Electron-Renderer
//
process.env.APP_ROOT = path.join(__dirname, "../..");
export const MAIN_DIST = path.join(process.env.APP_ROOT, "dist-electron");
export const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");
export const { VITE_DEV_SERVER_URL } = process.env;

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, "public")
  : RENDERER_DIST;

// Disable GPU Acceleration for Windows 7
if (process.platform === "win32" && os.release().startsWith("6.1")) {
  app.disableHardwareAcceleration();
}

// Set application name for Windows 10+ notifications
if (process.platform === "win32") {
  app.setAppUserModelId(app.getName());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const start = async (): Promise<void> => {
  const runtime = ManagedRuntime.make(
    makeAppLive({ userDataDir: app.getPath("userData") })
  );
  app.on("before-quit", () => {
    void runtime.dispose();
  });
  try {
    await runtime.runPromise(bootstrap(runtime));
  } catch (error) {
    dialog.showErrorBox(
      "Bookmark failed to start",
      error instanceof Error ? error.message : String(error)
    );
    app.quit();
  }
};

const ready = async (): Promise<void> => {
  await app.whenReady();
  await start();
};

// Evolu's Map upsert methods are missing on Electron main's node 24; the
// relay's Evolu imports are dynamic, so top-of-entry ordering suffices.
installEvoluNodePolyfills();

void ready();

app.on("activate", () => {
  showMainWindow();
});

// Keep the app alive when the window closes on macOS.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("second-instance", () => {
  showMainWindow();
});
