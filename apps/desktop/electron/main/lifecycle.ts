// Window / tray / IPC wiring for the Bookmark Electron shell. All Electron
// integration lives here; the Effect layer composition lives in
// @bookmark/server-core and this file bridges the two via a ManagedRuntime.
import { existsSync } from "node:fs";
import path from "node:path";

import { ActuatorBatch, SensorBatchAck } from "@bookmark/extension-protocol";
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
import { Effect, Schema } from "effect";
import type { ManagedRuntime } from "effect";
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  ipcMain,
  nativeImage,
  shell,
} from "electron";
import type { MenuItemConstructorOptions, NativeImage } from "electron";

const CHANNELS = {
  extensionStatus: "bookmark:extensionStatus",
  fetchOgImage: "bookmark:fetchOgImage",
  getConfig: "bookmark:getConfig",
  opAck: "bookmark:opAck",
  requestReingest: "bookmark:requestReingest",
  rotatePairingToken: "bookmark:rotatePairingToken",
  sendActuatorBatch: "bookmark:sendActuatorBatch",
  sendSensorBatchAck: "bookmark:sendSensorBatchAck",
  sensorBatch: "bookmark:sensorBatch",
  sourceSnapshot: "bookmark:sourceSnapshot",
} as const;

const WINDOW_HEIGHT = 750;
const WINDOW_WIDTH = 1100;

const isWebUrl = (url: string): boolean =>
  url.startsWith("https:") || url.startsWith("http:");

// --- OG image extraction (main process: renderer fetches are CORS-bound) ---
const OG_FETCH_TIMEOUT_MS = 5000;
const OG_HTML_CAP_BYTES = 512 * 1024;
const OG_CACHE_MAX = 1000;

const ogCache = new Map<string, string | null>();

const META_TAG_RE = /<(?:meta|link)\s[^>]*>/giu;
const ATTR_RE =
  /\s(?<name>property|name|rel|content|href)\s*=\s*(?<value>"[^"]*"|'[^']*')/giu;

/** Extracts og:image / twitter:image / image_src from raw HTML head markup. */
export const extractOgImage = (html: string): string | null => {
  for (const tag of html.match(META_TAG_RE) ?? []) {
    const attrs = new Map<string, string>();
    for (const attr of tag.matchAll(ATTR_RE)) {
      const name = attr.groups?.name ?? "";
      const value = attr.groups?.value ?? "";
      attrs.set(name, value.slice(1, -1).trim());
    }
    const key = (
      attrs.get("property") ??
      attrs.get("name") ??
      attrs.get("rel") ??
      ""
    ).toLowerCase();
    const isImageTag =
      key === "og:image" ||
      key === "og:image:secure_url" ||
      key === "twitter:image" ||
      key === "twitter:image:src" ||
      key === "image_src";
    if (isImageTag) {
      const value = attrs.get("content") ?? attrs.get("href") ?? "";
      if (value !== "") {
        return value;
      }
    }
  }
  return null;
};

/** Fetches a bookmark URL's HTML and resolves its social preview image. */
const fetchOgImageFor = async (pageUrl: string): Promise<string | null> => {
  const cached = ogCache.get(pageUrl);
  if (cached !== undefined) {
    return cached;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, OG_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(pageUrl, {
      headers: {
        // Some sites serve bots minimal HTML; a browser UA gets full metadata.
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      },
      signal: controller.signal,
    });
    if (!response.ok || response.body === null) {
      return null;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    // Streaming reads are sequential by nature — each chunk continues the doc.
    // oxlint-disable-next-line no-await-in-loop
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      html += decoder.decode(value, { stream: true });
      // Meta tags live in <head>; stop early once past it or at the cap.
      if (html.length > OG_HTML_CAP_BYTES || html.includes("</head>")) {
        break;
      }
    }
    const raw = extractOgImage(html);
    if (raw === null) {
      return null;
    }
    const resolved = new URL(raw, pageUrl);
    if (!isWebUrl(resolved.toString())) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const rememberOgImage = (pageUrl: string, imageUrl: string | null): void => {
  if (ogCache.size >= OG_CACHE_MAX) {
    const oldest = ogCache.keys().next();
    if (oldest.done !== true) {
      ogCache.delete(oldest.value);
    }
  }
  ogCache.set(pageUrl, imageUrl);
};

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
  readonly config: Config["Service"];
  readonly gateway: ExtensionGateway["Service"];
  readonly hostSync: HostSyncServer["Service"];
  readonly ingest: IngestWatch["Service"];
  readonly logger: Logger["Service"];
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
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
      ? { titleBarOverlay: true, titleBarStyle: "hiddenInset" as const }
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
    // Open devTools when the app runs against the dev server.
    window.webContents.openDevTools();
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
  const { config, gateway, ingest, runtime } = deps;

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

  // Social preview image for a bookmark URL; null when none found. Fetches
  // happen in the main process (renderer fetches are CORS-bound); results
  // cache per URL with a small LRU cap.
  ipcMain.handle(CHANNELS.fetchOgImage, (_event, payload: unknown) => {
    const run = async (): Promise<string | null> => {
      if (typeof payload !== "string" || !isWebUrl(payload)) {
        return null;
      }
      const image = await fetchOgImageFor(payload);
      rememberOgImage(payload, image);
      return image;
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
};

export const bootstrap = (
  runtime: ManagedRuntime.ManagedRuntime<AppServices, never>
): Effect.Effect<void, GatewayError | IngestWatchError, AppServices> =>
  Effect.gen(function* bootstrapEffect() {
    const config = yield* Config;
    const gateway = yield* ExtensionGateway;
    const ingest = yield* IngestWatch;
    const hostSync = yield* HostSyncServer;
    const logger = yield* Logger;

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
      config,
      gateway,
      hostSync,
      ingest,
      logger,
      runtime,
    };
    registerIpcHandlers(deps);
    createWindow();
    createTray({ config, hostSync, runtime });

    yield* Effect.log(
      `bookmark desktop ready (extension port ${String(config.ports.extension)}, relay port ${String(config.ports.relay)})`
    );
  });
