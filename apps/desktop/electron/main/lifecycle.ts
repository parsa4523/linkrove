// Window / tray / app-bootstrap wiring for the Bookmark Electron shell. The
// capture pipeline (capture-pipeline.ts) and the renderer IPC handlers
// (ipc-core.ts) are split out of here; the Effect layer composition lives in
// @bookmark/server-core and this file bridges the two via a ManagedRuntime.
import { existsSync } from "node:fs";
import path from "node:path";

import { CaptureStore } from "@bookmark/server-core/capture-store";
import { Config } from "@bookmark/server-core/config";
import { EvoluRelay } from "@bookmark/server-core/evolu-relay";
import { ExtensionGateway } from "@bookmark/server-core/extension-gateway";
import type {
  GatewayBridge,
  GatewayError,
} from "@bookmark/server-core/extension-gateway";
import { IngestWatch } from "@bookmark/server-core/ingest-watch";
import type {
  IngestWatchBridge,
  IngestWatchError,
} from "@bookmark/server-core/ingest-watch";
import type { AppServices } from "@bookmark/server-core/layers";
import { Logger } from "@bookmark/server-core/logger";
import { SqlClient } from "@bookmark/server-core/sql";
import { Effect } from "effect";
import type { ManagedRuntime } from "effect";
import { BrowserWindow, Menu, Tray, app, nativeImage, shell } from "electron";
import type { MenuItemConstructorOptions, NativeImage } from "electron";

import { makeCapturePipeline } from "./capture-pipeline";
import { IPC_CHANNELS as CHANNELS } from "./ipc-channels";
import { registerCoreIpcHandlers } from "./ipc-core";
import { isWebUrl } from "./page-metadata";

const WINDOW_HEIGHT = 750;
const WINDOW_WIDTH = 1100;

const appRoot = (): string =>
  process.env.APP_ROOT ?? path.join(import.meta.dirname, "../..");

const rendererDist = (): string => path.join(appRoot(), "dist");

const publicDir = (): string => process.env.VITE_PUBLIC ?? rendererDist();

const preloadPath = (): string =>
  path.join(import.meta.dirname, "../preload/index.mjs");

const sendToAllWindows = (channel: string, payload: unknown): void => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, payload);
  }
};

interface LifecycleDeps {
  readonly captureStore: CaptureStore["Service"];
  readonly config: Config["Service"];
  readonly evoluRelay: EvoluRelay["Service"];
  readonly gateway: ExtensionGateway["Service"];
  readonly ingest: IngestWatch["Service"];
  readonly logger: Logger["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly sql: SqlClient["Service"];
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;

export const createWindow = (): void => {
  if (win !== null && !win.isDestroyed()) {
    win.focus();
    return;
  }
  const window = new BrowserWindow({
    height: WINDOW_HEIGHT,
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
      : {}),
    title: "Bookmark",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: preloadPath(),
      sandbox: false,
    },
    width: WINDOW_WIDTH,
  });
  win = window;
  const devUrl = process.env.VITE_DEV_SERVER_URL;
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
    win = null;
  });
  // Make all links open with the browser, not with the application.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  // A plain navigation (no target=_blank) must not hijack the app window.
  window.webContents.on("will-navigate", (event, url) => {
    if (isWebUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });
};

export const showMainWindow = (): void => {
  if (win !== null && !win.isDestroyed()) {
    if (win.isMinimized()) {
      win.restore();
    }
    win.show();
    win.focus();
    return;
  }
  createWindow();
};

const trayIcon = (): NativeImage => {
  const iconPath = path.join(publicDir(), "favicon.ico");
  return existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();
};

export const createTray = (): void => {
  if (tray !== null) {
    tray.destroy();
    tray = null;
  }
  const icon = trayIcon();
  if (icon.isEmpty()) {
    return;
  }
  const nextTray = new Tray(icon);
  nextTray.setToolTip("Bookmark");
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
  const { captureStore, config, evoluRelay, gateway, ingest, runtime, sql } =
    deps;
  const capturePipeline = makeCapturePipeline({
    captureStore,
    runtime,
    sql,
  });
  registerCoreIpcHandlers({
    capturePipeline,
    config,
    evoluRelay,
    gateway,
    ingest,
    runtime,
    sql,
  });
};

export const bootstrap = (
  runtime: ManagedRuntime.ManagedRuntime<AppServices, never>
): Effect.Effect<void, GatewayError | IngestWatchError, AppServices> =>
  Effect.gen(function* bootstrapEffect() {
    const captureStore = yield* CaptureStore;
    const config = yield* Config;
    const evoluRelay = yield* EvoluRelay;
    const gateway = yield* ExtensionGateway;
    const ingest = yield* IngestWatch;
    const logger = yield* Logger;
    const sql = yield* SqlClient;

    const gatewayBridge: GatewayBridge = {
      onExtensionStatus: (status) => {
        sendToAllWindows(CHANNELS.extensionStatus, status);
      },
      onOpAck: (ack) => {
        sendToAllWindows(CHANNELS.opAck, ack);
      },
      onSensorBatch: (batch) => {
        sendToAllWindows(CHANNELS.sensorBatch, batch);
      },
    };
    gateway.setRendererBridge(gatewayBridge);

    const ingestBridge: IngestWatchBridge = {
      onSourceError: (error) => {
        logger.warn(`ingest source error (${error.sourceId})`, {
          message: error.message,
        });
      },
      onSourceSnapshot: (snapshot) => {
        sendToAllWindows(CHANNELS.sourceSnapshot, snapshot);
      },
    };
    ingest.setRendererBridge(ingestBridge);

    yield* gateway.start();
    yield* ingest.start();

    const deps: LifecycleDeps = {
      captureStore,
      config,
      evoluRelay,
      gateway,
      ingest,
      logger,
      runtime,
      sql,
    };
    registerIpcHandlers(deps);
    createWindow();
    createTray();

    yield* Effect.log(
      `bookmark desktop ready (extension port ${String(config.ports.extension)}, relay port ${String(config.ports.relay)})`
    );
  });
