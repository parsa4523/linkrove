// Window / tray / IPC wiring for the Bookmark Electron shell. All Electron
// integration lives here; the Effect layer composition lives in
// @bookmark/server-core and this file bridges the two via a ManagedRuntime.
import { existsSync } from "node:fs";
import path from "node:path";

import { ActuatorBatch, SensorBatchAck } from "@bookmark/extension-protocol";
import type { PageMetadata } from "@bookmark/extension-protocol";
import { CaptureStore } from "@bookmark/server-core/capture-store";
import { Config } from "@bookmark/server-core/config";
import { ExtensionGateway } from "@bookmark/server-core/extension-gateway";
import type {
  GatewayBridge,
  GatewayError,
} from "@bookmark/server-core/extension-gateway";
import { HostSyncServer } from "@bookmark/server-core/host-sync-server";
import { IngestWatch } from "@bookmark/server-core/ingest-watch";
import type {
  IngestWatchBridge,
  IngestWatchError,
} from "@bookmark/server-core/ingest-watch";
import type { AppServices } from "@bookmark/server-core/layers";
import { Logger } from "@bookmark/server-core/logger";
import { SqlClient } from "@bookmark/server-core/sql";
import { Effect, Schema, Semaphore } from "effect";
import type { ManagedRuntime } from "effect";
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  ipcMain,
  nativeImage,
  nativeTheme,
  shell,
} from "electron";
import type { MenuItemConstructorOptions, NativeImage } from "electron";

import { fetchImageBytes } from "./capture-fetch";
import { makeCaptureManager } from "./capture-manager";
import { registerCapturesIpc } from "./captures-ipc";
import { makeCoverResolver, metadataForUrl } from "./cover-resolver";
import { isWebUrl } from "./page-metadata";

const CHANNELS = {
  extensionStatus: "bookmark:extensionStatus",
  fetchPageMetadata: "bookmark:fetchPageMetadata",
  getConfig: "bookmark:getConfig",
  opAck: "bookmark:opAck",
  requestReingest: "bookmark:requestReingest",
  rotatePairingToken: "bookmark:rotatePairingToken",
  sendActuatorBatch: "bookmark:sendActuatorBatch",
  sendSensorBatchAck: "bookmark:sendSensorBatchAck",
  sensorBatch: "bookmark:sensorBatch",
  setThemeSource: "bookmark:setThemeSource",
  sourceSnapshot: "bookmark:sourceSnapshot",
} as const;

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
  readonly gateway: ExtensionGateway["Service"];
  readonly hostSync: HostSyncServer["Service"];
  readonly ingest: IngestWatch["Service"];
  readonly logger: Logger["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly sql: SqlClient["Service"];
}

interface TrayDeps {
  readonly config: Config["Service"];
  readonly hostSync: HostSyncServer["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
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

const toggleRelay = (deps: TrayDeps, enabled: boolean): Effect.Effect<void> =>
  Effect.gen(function* toggleRelayEffect() {
    if (enabled) {
      yield* deps.hostSync
        .start()
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning(`relay start failed: ${error.message}`)
          )
        );
      yield* deps.config.setRelayEnabled(true).pipe(Effect.ignore);
      return;
    }
    yield* deps.hostSync.stop().pipe(Effect.ignore);
    yield* deps.config.setRelayEnabled(false).pipe(Effect.ignore);
  });

export const createTray = (deps: TrayDeps): void => {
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
        void deps.runtime.runPromise(
          Effect.logInfo("sync-now requested (stub)")
        );
      },
      label: "Sync now",
    },
    {
      checked: deps.hostSync.isRunning(),
      click: (item) => {
        const apply = async (): Promise<void> => {
          await deps.runtime.runPromise(toggleRelay(deps, item.checked));
          createTray(deps);
        };
        void apply();
      },
      label: "Host relay",
      type: "checkbox",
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
  const { captureStore, config, gateway, ingest, runtime, sql } = deps;
  const captureManager = makeCaptureManager({
    fetchBytes: fetchImageBytes,
    log: (message) => {
      void runtime.runPromise(Effect.logWarning(message));
    },
    now: Date.now,
    run: runtime.runPromise,
    semaphore: Semaphore.makeUnsafe(4),
    store: captureStore,
  });
  const resolver = makeCoverResolver({
    log: (message) => {
      void runtime.runPromise(Effect.logWarning(message));
    },
    manager: captureManager,
    metadata: metadataForUrl(runtime, sql),
    now: Date.now,
    run: runtime.runPromise,
    store: captureStore,
  });
  registerCapturesIpc({
    capturesDir: config.paths.capturesDir,
    manager: captureManager,
    resolver,
  });

  ipcMain.handle(CHANNELS.getConfig, () =>
    runtime.runPromise(
      Effect.gen(function* getConfig() {
        const token = yield* config.getToken();
        const relayEnabled = yield* config.isRelayEnabled();
        return {
          deviceName: config.deviceName,
          extensionPort: config.ports.extension,
          hasPairingToken: token.length > 0,
          relayEnabled,
          relayPort: config.ports.relay,
        };
      })
    )
  );

  ipcMain.handle(CHANNELS.rotatePairingToken, () =>
    runtime.runPromise(config.rotateToken())
  );

  // Full page metadata for a bookmark URL (title/description/image/logo),
  // persisted in relay.db's page_metadata cache (7-day TTL); null only on
  // invalid input. Fetches happen in the main process (renderer fetches are
  // CORS-bound). SQLite errors degrade to fetch-without-persistence. After a
  // valid page resolves, a detached resolveCover kick warms page_cover (the
  // capture manager's in-flight map collapses it with the card's own ask).
  ipcMain.handle(CHANNELS.fetchPageMetadata, (_event, payload: unknown) => {
    const fetchMetadata = metadataForUrl(runtime, sql);
    const run = async (): Promise<PageMetadata | null> => {
      if (typeof payload !== "string" || !isWebUrl(payload)) {
        return null;
      }
      const metadata = await fetchMetadata(payload);
      void resolver.resolveCover(payload);
      return metadata;
    };
    return run();
  });

  ipcMain.handle(CHANNELS.sendSensorBatchAck, (_event, payload: unknown) =>
    runtime.runPromise(
      Effect.gen(function* sendSensorBatchAck() {
        const ack = Schema.decodeUnknownSync(SensorBatchAck)(payload);
        yield* gateway.sendSensorBatchAck(ack);
      }).pipe(
        Effect.catchDefect((defect) =>
          Effect.logWarning("malformed sensorBatchAck payload", { defect })
        )
      )
    )
  );

  ipcMain.handle(CHANNELS.sendActuatorBatch, (_event, payload: unknown) =>
    runtime.runPromise(
      Effect.gen(function* sendActuatorBatch() {
        const batch = Schema.decodeUnknownSync(ActuatorBatch)(payload);
        yield* gateway.sendActuatorBatch(batch);
      }).pipe(
        Effect.catchDefect((defect) =>
          Effect.logWarning("malformed actuatorBatch payload", { defect })
        )
      )
    )
  );

  ipcMain.handle(CHANNELS.requestReingest, (_event, sourceId: unknown) =>
    runtime.runPromise(
      Effect.gen(function* requestReingest() {
        if (typeof sourceId !== "string") {
          yield* Effect.logWarning(
            "requestReingest requires a string sourceId"
          );
          return;
        }
        yield* ingest
          .requestReingest(sourceId)
          .pipe(
            Effect.catchTag("IngestWatchError", (error) =>
              Effect.logWarning(`reingest failed: ${error.message}`)
            )
          );
      })
    )
  );

  // Vibrancy materials follow the native appearance, so the sidebar blur must
  // track the in-app theme (use-theme.ts), not the OS — otherwise ink tokens
  // land on the wrong material whenever the two diverge.
  ipcMain.handle(CHANNELS.setThemeSource, (_event, payload: unknown) => {
    if (payload === "dark" || payload === "light" || payload === "system") {
      nativeTheme.themeSource = payload;
    }
  });
};

export const bootstrap = (
  runtime: ManagedRuntime.ManagedRuntime<AppServices, never>
): Effect.Effect<void, GatewayError | IngestWatchError, AppServices> =>
  Effect.gen(function* bootstrapEffect() {
    const captureStore = yield* CaptureStore;
    const config = yield* Config;
    const gateway = yield* ExtensionGateway;
    const ingest = yield* IngestWatch;
    const hostSync = yield* HostSyncServer;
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
      gateway,
      hostSync,
      ingest,
      logger,
      runtime,
      sql,
    };
    registerIpcHandlers(deps);
    createWindow();
    createTray({ config, hostSync, runtime });

    yield* Effect.log(
      `bookmark desktop ready (extension port ${String(config.ports.extension)}, relay port ${String(config.ports.relay)})`
    );
  });
