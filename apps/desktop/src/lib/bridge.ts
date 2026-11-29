// Typed access to the Electron preload bridge (window.bookmark), per the
// pinned IPC contract. When window.bookmark is absent (plain-browser dev via
// `bun run dev`) a stub is returned so the renderer still boots: no events
// arrive, config reports no relay, and outbound calls resolve harmlessly.
import { EXTENSION_WS_PORT, RELAY_PORT } from "@bookmark/extension-protocol";
import type {
  ActuatorBatchMessage,
  OpAckMessage,
  PageMetadata,
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@bookmark/extension-protocol";
import type { ParsedNode } from "@bookmark/ingest/diff";

export type {
  ActuatorBatchMessage,
  OpAckMessage,
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@bookmark/extension-protocol";

/** One parsed node from a browser bookmark snapshot (@bookmark/ingest parsers). */
export type ParsedNodeMessage = ParsedNode;

export interface SourceSnapshot {
  browser: string;
  nodes: ParsedNode[];
  parsedAt: string;
  profile: string;
  sourceId: string;
}

export interface BridgeConfig {
  deviceName: string;
  extensionPort: number;
  hasPairingToken: boolean;
  relayEnabled: boolean;
  relayPort: number;
}

export interface ExtensionStatus {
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
  onExtensionStatus: (
    handler: (status: ExtensionStatus) => void
  ) => Unsubscribe;
  onOpAck: (handler: (ack: OpAckMessage) => void) => Unsubscribe;
  onSensorBatch: (handler: (batch: SensorBatchMessage) => void) => Unsubscribe;
  onSourceSnapshot: (
    handler: (snapshot: SourceSnapshot) => void
  ) => Unsubscribe;
  registerEvoluOwnerId: (ownerId: string) => Promise<void>;
  requestReingest: (sourceId: string) => Promise<void>;
  resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
  resolveFavicon: (input: ResolveFaviconRequest) => Promise<string | null>;
  rotatePairingToken: () => Promise<string>;
  sendActuatorBatch: (batch: ActuatorBatchMessage) => Promise<void>;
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
      hasPairingToken: false,
      relayEnabled: false,
      relayPort: RELAY_PORT,
    }),
  onExtensionStatus: () => noop,
  onOpAck: () => noop,
  onSensorBatch: () => noop,
  onSourceSnapshot: () => noop,
  registerEvoluOwnerId: () => Promise.resolve(),
  requestReingest: () => Promise.resolve(),
  resolveCover: () => Promise.resolve(null),
  resolveFavicon: () => Promise.resolve(null),
  rotatePairingToken: () => Promise.resolve(""),
  sendActuatorBatch: () => Promise.resolve(),
  sendSensorBatchAck: () => Promise.resolve(),
  setThemeSource: () => Promise.resolve(),
};

const BRIDGE_METHODS = [
  "captureImage",
  "fetchPageMetadata",
  "getConfig",
  "onExtensionStatus",
  "onOpAck",
  "onSensorBatch",
  "onSourceSnapshot",
  "registerEvoluOwnerId",
  "requestReingest",
  "resolveCover",
  "resolveFavicon",
  "rotatePairingToken",
  "sendActuatorBatch",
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
