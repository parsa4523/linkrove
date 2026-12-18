import os from "node:os";

import { installEvoluNodePolyfills } from "@linkrove/schema/polyfill";
import { makeAppLive } from "@linkrove/server-core/layers";
import type { AppServices } from "@linkrove/server-core/layers";
import { ManagedRuntime } from "effect";
import { app, dialog, protocol } from "electron";

import {
  bootstrap,
  closeCapturePipeline,
  destroyTray,
  showMainWindow,
} from "./lifecycle";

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

const remoteDebuggingPort = process.env.REMOTE_DEBUGGING_PORT;
if (
  !app.isPackaged &&
  remoteDebuggingPort !== undefined &&
  remoteDebuggingPort !== ""
) {
  app.commandLine.appendSwitch("remote-debugging-port", remoteDebuggingPort);
}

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

let activeRuntime: ManagedRuntime.ManagedRuntime<AppServices, never> | null =
  null;
let bootstrapReady = false;
let isQuitting = false;
let disposed = false;

const disposeAndQuit = async (): Promise<void> => {
  try {
    destroyTray();
    closeCapturePipeline();
    if (activeRuntime !== null) {
      await activeRuntime.dispose();
      activeRuntime = null;
    }
  } catch {
    // Best-effort shutdown cleanup.
  } finally {
    disposed = true;
    app.quit();
  }
};

app.on("before-quit", (event) => {
  if (disposed) {
    return;
  }
  event.preventDefault();
  if (isQuitting) {
    return;
  }
  isQuitting = true;
  void disposeAndQuit();
});

const start = async (): Promise<void> => {
  try {
    const runtime = ManagedRuntime.make(
      makeAppLive({ userDataDir: app.getPath("userData") })
    );
    activeRuntime = runtime;
    await runtime.runPromise(bootstrap(runtime));
    bootstrapReady = true;
  } catch (error) {
    dialog.showErrorBox(
      "Linkrove failed to start",
      error instanceof Error ? error.message : String(error)
    );
    app.quit();
  }
};

const ready = async (): Promise<void> => {
  try {
    await app.whenReady();
    await start();
  } catch (error) {
    dialog.showErrorBox(
      "Linkrove failed to start",
      error instanceof Error ? error.message : String(error)
    );
    app.quit();
  }
};

// Evolu's Map upsert methods are missing on Electron main's node 24; the
// relay's Evolu imports are dynamic, so top-of-entry ordering suffices.
installEvoluNodePolyfills();

void ready();

app.on("activate", () => {
  if (bootstrapReady) {
    showMainWindow();
  }
});

// Keep the app alive when the window closes on macOS.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("second-instance", () => {
  if (bootstrapReady) {
    showMainWindow();
  }
});
