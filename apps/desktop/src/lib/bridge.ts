// Typed access to the Electron preload bridge (window.bookmark). When
// window.bookmark is absent (plain-browser dev via `bun run dev`) a stub is
// returned so the renderer still boots cleanly.
import { EXTENSION_WS_PORT, RELAY_PORT } from "@bookmark/extension-protocol";
import type {
  Browser,
  PageMetadata,
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@bookmark/extension-protocol";

export type {
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@bookmark/extension-protocol";

export interface BridgeConfig {
  deviceName: string;
  extensionPort: number;
  relayEnabled: boolean;
  relayPort: number;
}

export interface ConnectedExtension {
  readonly browser: Browser;
  readonly browserClientId: string;
  readonly profileAlias: string;
}

export interface ExtensionStatus {
  clients: readonly ConnectedExtension[];
  connected: number;
}

/** A locally captured image ref served by the capture:// scheme. */
export interface ResolvedCover {
  readonly height: number | null;
  readonly ref: string;
  readonly source: "opengraph" | "screenshot" | "spotify" | "youtube";
  readonly width: number | null;
}

export interface ResolveFaviconRequest {
  readonly host: string;
  readonly logoUrl?: string | null;
  readonly pageUrl?: string | null;
}

export type Unsubscribe = () => void;

export interface BookmarkBridge {
  captureImage: (remoteUrl: string) => Promise<string | null>;
  fetchPageMetadata: (url: string) => Promise<PageMetadata | null>;
  getConfig: () => Promise<BridgeConfig>;
  getExtensionStatus: () => Promise<ExtensionStatus>;
  markIngestReady: () => Promise<void>;
  onExtensionStatus: (
    handler: (status: ExtensionStatus) => void
  ) => Unsubscribe;
  onSensorBatch: (handler: (batch: SensorBatchMessage) => void) => Unsubscribe;
  registerEvoluOwnerId: (ownerId: string) => Promise<void>;
  resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
  resolveFavicon: (input: ResolveFaviconRequest) => Promise<string | null>;
  sendSensorBatchAck: (ack: SensorBatchAckMessage) => Promise<void>;
  setThemeSource: (theme: "dark" | "light" | "system") => Promise<void>;
}

// oxlint-disable-next-line no-empty-function -- intentional no-op unsubscribe (dev stub)
const noop: Unsubscribe = () => {};

const devStub: BookmarkBridge = {
  captureImage: () => Promise.resolve(null),
  fetchPageMetadata: () => Promise.resolve(null),
  getConfig: () =>
    Promise.resolve({
      deviceName: "browser-dev",
      extensionPort: EXTENSION_WS_PORT,
      relayEnabled: false,
      relayPort: RELAY_PORT,
    }),
  getExtensionStatus: () => Promise.resolve({ clients: [], connected: 0 }),
  markIngestReady: () => Promise.resolve(),
  onExtensionStatus: () => noop,
  onSensorBatch: () => noop,
  registerEvoluOwnerId: () => Promise.resolve(),
  resolveCover: () => Promise.resolve(null),
  resolveFavicon: () => Promise.resolve(null),
  sendSensorBatchAck: () => Promise.resolve(),
  setThemeSource: () => Promise.resolve(),
};

const BRIDGE_METHODS = [
  "captureImage",
  "fetchPageMetadata",
  "getConfig",
  "getExtensionStatus",
  "markIngestReady",
  "onExtensionStatus",
  "onSensorBatch",
  "registerEvoluOwnerId",
  "resolveCover",
  "resolveFavicon",
  "sendSensorBatchAck",
  "setThemeSource",
] as const;

const isBookmarkBridge = (value: unknown): value is BookmarkBridge => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return BRIDGE_METHODS.every((key) => typeof candidate[key] === "function");
};

/** Resolves the preload bridge, or the dev stub when running in a browser. */
export const bookmarkBridge = (): BookmarkBridge => {
  if (typeof window === "undefined") {
    return devStub;
  }
  const candidate: unknown = (window as unknown as { bookmark?: unknown })
    .bookmark;
  return isBookmarkBridge(candidate) ? candidate : devStub;
};
