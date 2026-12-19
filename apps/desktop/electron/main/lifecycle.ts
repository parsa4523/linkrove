// Window / tray / app-bootstrap wiring for the Linkrove Electron shell. The
// capture pipeline (capture-pipeline.ts) and the renderer IPC handlers
// (ipc-core.ts) are split out of here; the Effect layer composition lives in
// @linkrove/server-core and this file bridges the two via a ManagedRuntime.
import { existsSync } from "node:fs";
import path from "node:path";

import { CaptureStore } from "@linkrove/server-core/capture-store";
import { Config } from "@linkrove/server-core/config";
import { EvoluRelay } from "@linkrove/server-core/evolu-relay";
import { ExtensionGateway } from "@linkrove/server-core/extension-gateway";
import type {
  GatewayBridge,
  GatewayError,
} from "@linkrove/server-core/extension-gateway";
import type { AppServices } from "@linkrove/server-core/layers";
import { SqlClient } from "@linkrove/server-core/sql";
import { SyncCoordinator } from "@linkrove/server-core/sync-coordinator";
import { Effect } from "effect";
import type { ManagedRuntime } from "effect";
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  nativeImage,
  session,
  shell,
} from "electron";
import type { MenuItemConstructorOptions, NativeImage } from "electron";

import { makeCapturePipeline } from "./capture-pipeline";
import type { CapturePipeline } from "./capture-pipeline";
import { IPC_CHANNELS as CHANNELS } from "./ipc-channels";
import { registerCoreIpcHandlers } from "./ipc-core";
import { isWebUrl } from "./safe-fetch";

const WINDOW_HEIGHT = 750;
const WINDOW_WIDTH = 1100;

const rendererDist = (): string =>
  path.join(import.meta.dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`);

const publicDir = (): string =>
  MAIN_WINDOW_VITE_DEV_SERVER_URL === undefined
    ? rendererDist()
    : path.join(import.meta.dirname, "../../public");

const devAppIconPath = (): string | null => {
  if (app.isPackaged) {
    return null;
  }
  const iconPath = path.join(import.meta.dirname, "../../build/icon.png");
  return existsSync(iconPath) ? iconPath : null;
};

const applyDevDockIcon = (): void => {
  if (process.platform !== "darwin" || app.dock === undefined) {
    return;
  }
  const iconPath = devAppIconPath();
  if (iconPath === null) {
    return;
  }
  const image = nativeImage.createFromPath(iconPath);
  if (!image.isEmpty()) {
    app.dock.setIcon(image);
  }
};

const preloadPath = (): string => path.join(import.meta.dirname, "preload.cjs");

interface LifecycleDeps {
  readonly captureStore: CaptureStore["Service"];
  readonly config: Config["Service"];
  readonly evoluRelay: EvoluRelay["Service"];
  readonly gateway: ExtensionGateway["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly sql: SqlClient["Service"];
  readonly syncCoordinator: SyncCoordinator["Service"];
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let activeCapturePipeline: CapturePipeline | null = null;
let activeGateway: ExtensionGateway["Service"] | null = null;
let activeRuntime: ManagedRuntime.ManagedRuntime<AppServices, never> | null =
  null;

export const getMainWindow = (): BrowserWindow | null =>
  win !== null && !win.isDestroyed() ? win : null;

const sendToMainWindow = (channel: string, payload: unknown): void => {
  const mainWindow = getMainWindow();
  if (mainWindow !== null) {
    mainWindow.webContents.send(channel, payload);
  }
};

const devOriginFor = (devUrl: string | undefined): string | null => {
  if (devUrl === undefined || devUrl === "") {
    return null;
  }
  try {
    return new URL(devUrl).origin;
  } catch {
    return null;
  }
};

const runBestEffort = async (promise: Promise<unknown>): Promise<void> => {
  try {
    await promise;
  } catch {
    // Best-effort background call; failures must not surface unhandled.
  }
};

const installSessionPermissions = (): void => {
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, _permission, respond) => {
      respond(false);
    }
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
};

export const createWindow = (): void => {
  const existing = getMainWindow();
  if (existing !== null) {
    existing.focus();
    return;
  }
  const devIcon = process.platform === "darwin" ? null : devAppIconPath();
  const window = new BrowserWindow({
    height: WINDOW_HEIGHT,
    ...(devIcon === null ? {} : { icon: devIcon }),
    // macOS hiddenInset: the HTML header drags the window (see .app-drag).
    // titleBarOverlay enables the Window Controls Overlay API, so the
    // renderer can read the traffic-light inset via env(titlebar-area-*).
    ...(process.platform === "darwin"
      ? {
          // Transparent window background is REQUIRED for vibrancy: Electron
          // defaults backgroundColor to opaque white, which fills the NSWindow
          // layer — the NSVisualEffectView then blurs that white fill instead
          // of the desktop, so the material reads as a flat surface (proven by
          // the full-transparency probe: whole window renders flat white).
          // "#" + 8-digit hex keeps native shadow/rounding (vs transparent).
          backgroundColor: "#00000000",
          titleBarOverlay: true,
          titleBarStyle: "hiddenInset" as const,
          // Native frosted glass behind the page: the sidebar rail is
          // transparent (html.vibrancy in index.css) so the material shows
          // through it; the main panel paints opaque on top. "under-window"
          // is one of the most translucent NSVisualEffect materials — heavy
          // frosts ("menu", "sidebar") read as opaque over dark backdrops,
          // which made the vibrancy indistinguishable from a flat canvas.
          vibrancy: "under-window" as const,
          visualEffectState: "followWindow" as const,
        }
      : {
          autoHideMenuBar: true,
        }),
    title: "Linkrove",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: preloadPath(),
      sandbox: true,
    },
    width: WINDOW_WIDTH,
  });
  win = window;
  const devUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL;
  const devOrigin = devOriginFor(devUrl);
  if (devUrl === undefined || devUrl === "") {
    void window.loadFile(path.join(rendererDist(), "index.html"));
  } else {
    void window.loadURL(devUrl);
    // Open devTools when the app runs against the dev server. Detached, not
    // docked: an open DevTools disables window transparency (vibrancy dies —
    // Electron docs, transparent-window limitations), and docked devtools sit
    // inside the very window that must stay transparent.
    window.webContents.openDevTools({ mode: "detach" });
  }
  window.on("closed", () => {
    if (win === window) {
      win = null;
    }
    // On macOS the app stays running with no window open; mark the renderer
    // unready so incoming extension SensorBatches buffer instead of dropping.
    if (activeGateway !== null && activeRuntime !== null) {
      void runBestEffort(
        activeRuntime.runPromise(activeGateway.markRendererUnready())
      );
    }
  });
  window.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  // Make all external links open in the system browser, not the application.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) {
      void runBestEffort(shell.openExternal(url));
    }
    return { action: "deny" };
  });
  // Block every navigation except exact dev-server origin reloads during dev.
  window.webContents.on("will-navigate", (event, url) => {
    if (devOrigin !== null) {
      try {
        if (new URL(url).origin === devOrigin) {
          return;
        }
      } catch {
        // Fall through and block invalid URLs.
      }
    }
    event.preventDefault();
    if (isWebUrl(url)) {
      void runBestEffort(shell.openExternal(url));
    }
  });
};

export const showMainWindow = (): void => {
  const existing = getMainWindow();
  if (existing !== null) {
    if (existing.isMinimized()) {
      existing.restore();
    }
    existing.show();
    existing.focus();
    return;
  }
  createWindow();
};

const trayIcon = (): NativeImage => {
  const candidates = [
    path.join(publicDir(), "tray-icon.png"),
    path.join(publicDir(), "favicon.ico"),
  ];
  for (const iconPath of candidates) {
    if (!existsSync(iconPath)) {
      continue;
    }
    const image = nativeImage.createFromPath(iconPath);
    if (!image.isEmpty()) {
      return process.platform === "darwin"
        ? image.resize({ height: 18, width: 18 })
        : image;
    }
  }
  return nativeImage.createEmpty();
};

export const destroyTray = (): void => {
  if (tray !== null) {
    tray.destroy();
    tray = null;
  }
};

export const closeCapturePipeline = (): void => {
  if (activeCapturePipeline !== null) {
    activeCapturePipeline.close();
    activeCapturePipeline = null;
  }
};

export const createTray = (): void => {
  destroyTray();
  const icon = trayIcon();
  if (icon.isEmpty()) {
    return;
  }
  const nextTray = new Tray(icon);
  nextTray.setToolTip("Linkrove");
  const template: MenuItemConstructorOptions[] = [
    {
      click: () => {
        showMainWindow();
      },
      label: "Open",
    },
    {
      click: () => {
        app.quit();
      },
      label: "Quit",
    },
  ];
  nextTray.setContextMenu(Menu.buildFromTemplate(template));
  tray = nextTray;
};

const registerIpcHandlers = (deps: LifecycleDeps): void => {
  const {
    captureStore,
    config,
    evoluRelay,
    gateway,
    runtime,
    sql,
    syncCoordinator,
  } = deps;
  const capturePipeline = makeCapturePipeline({
    captureStore,
    runtime,
    sql,
  });
  activeCapturePipeline = capturePipeline;
  registerCoreIpcHandlers({
    capturePipeline,
    config,
    evoluRelay,
    gateway,
    getMainWindow,
    runtime,
    syncCoordinator,
  });
};

export const bootstrap = Effect.fn("desktop.bootstrap")(function* bootstrap(
  runtime: ManagedRuntime.ManagedRuntime<AppServices, never>
): Effect.fn.Return<void, GatewayError, AppServices> {
  const captureStore = yield* CaptureStore;
  const config = yield* Config;
  const evoluRelay = yield* EvoluRelay;
  const gateway = yield* ExtensionGateway;
  const sql = yield* SqlClient;
  const syncCoordinator = yield* SyncCoordinator;

  activeGateway = gateway;
  activeRuntime = runtime;
  installSessionPermissions();

  const gatewayBridge: GatewayBridge = {
    onExtensionStatus: (status) => {
      sendToMainWindow(CHANNELS.extensionStatus, status);
    },
    onSensorBatch: (batch) => {
      sendToMainWindow(CHANNELS.sensorBatch, batch);
    },
  };
  gateway.setRendererBridge(gatewayBridge);

  syncCoordinator.setEventSink({
    onPairingCompleted: (event) => {
      sendToMainWindow(CHANNELS.syncPairingCompleted, event);
    },
    onSnapshot: (snapshot) => {
      sendToMainWindow(CHANNELS.syncState, snapshot);
    },
  });

  yield* gateway.start();

  const deps: LifecycleDeps = {
    captureStore,
    config,
    evoluRelay,
    gateway,
    runtime,
    sql,
    syncCoordinator,
  };
  registerIpcHandlers(deps);
  applyDevDockIcon();
  createWindow();
  createTray();

  yield* Effect.log(
    `linkrove desktop ready (extension port ${String(config.ports.extension)}, relay port ${String(config.ports.relay)})`
  );
});
