// Typed access to the Electron preload bridge (window.linkrove). When
// window.linkrove is absent (plain-browser dev via `bun run dev`) a stub is
// returned so the renderer still boots cleanly.
import { EXTENSION_WS_PORT, RELAY_PORT } from "@linkrove/extension-protocol";
import type {
  Browser,
  PageMetadata,
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@linkrove/extension-protocol";
import type {
  ActivePairingSessionView,
  InitiateNearbyPairingResult,
  JoinLibraryResult,
  PairingCompletedEvent,
  SyncSnapshot,
} from "@linkrove/server-core/sync-coordinator";
import type { CustomRelayRecord } from "@linkrove/server-core/sync-identity";

export type {
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@linkrove/extension-protocol";
export type {
  ActivePairingSessionView,
  IncomingPairingRequestView,
  InitiateNearbyPairingResult,
  JoinLibraryResult,
  NearbyPeerView,
  PairedPeerView,
  PairingCompletedEvent,
  PeerTransportKind,
  SyncSnapshot,
} from "@linkrove/server-core/sync-coordinator";
export type { CustomRelayRecord } from "@linkrove/server-core/sync-identity";
export type { TailscaleInfo } from "@linkrove/server-core/tailscale";

export interface BridgeConfig {
  deviceName: string;
  extensionPort: number;
  localRelayPort: number;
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

export type BridgeActionResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly error: string; readonly ok: false };

export type BridgeSaveBackupResult =
  | { readonly ok: true; readonly savedPath: string }
  | { readonly error: "cancelled" | "write-failed"; readonly ok: false };

export type BridgeOpenBackupResult =
  | { readonly ok: true; readonly text: string }
  | { readonly error: "cancelled" | "read-failed"; readonly ok: false };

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
  onSyncPairingCompleted: (
    handler: (event: PairingCompletedEvent) => void
  ) => Unsubscribe;
  onSyncState: (handler: (snapshot: SyncSnapshot) => void) => Unsubscribe;
  openBackup: () => Promise<BridgeOpenBackupResult>;
  registerEvoluOwnerId: (ownerId: string) => Promise<boolean>;
  resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
  resolveFavicon: (input: ResolveFaviconRequest) => Promise<string | null>;
  saveBackup: (text: string) => Promise<BridgeSaveBackupResult>;
  sendSensorBatchAck: (ack: SensorBatchAckMessage) => Promise<void>;
  setThemeSource: (theme: "dark" | "light" | "system") => Promise<void>;
  syncAddCustomRelay: (
    url: string
  ) => Promise<BridgeActionResult<CustomRelayRecord>>;
  syncApprovePairingRequest: (input: {
    readonly ownerId: string;
    readonly ownerMnemonic: string;
    readonly requestId: string;
  }) => Promise<boolean>;
  syncCancelPairingSession: () => Promise<void>;
  syncDeclinePairingRequest: (requestId: string) => Promise<void>;
  syncGetState: () => Promise<SyncSnapshot>;
  syncJoinLibrary: (
    input: string
  ) => Promise<BridgeActionResult<JoinLibraryResult>>;
  syncPairNearby: (
    peerId: string
  ) => Promise<BridgeActionResult<InitiateNearbyPairingResult>>;
  syncRefresh: () => Promise<SyncSnapshot>;
  syncRemoveCustomRelay: (id: string) => Promise<void>;
  syncRemovePairedPeer: (peerId: string) => Promise<void>;
  syncSetMdnsEnabled: (enabled: boolean) => Promise<void>;
  syncSetTailscaleEnabled: (enabled: boolean) => Promise<void>;
  syncStartPairingSession: (input: {
    readonly ownerId: string;
    readonly ownerMnemonic: string;
  }) => Promise<ActivePairingSessionView>;
}

export const EMPTY_SYNC_SNAPSHOT: SyncSnapshot = {
  activePairingSession: null,
  bridgePort: 0,
  customRelays: [],
  desiredRelayUrls: [],
  deviceName: "browser-dev",
  fingerprint: "",
  incomingRequests: [],
  localRelayUrl: "",
  mdnsActive: false,
  mdnsEnabled: true,
  mdnsError: null,
  nearbyPeers: [],
  pairedPeers: [],
  peerId: "browser-dev",
  relayPort: RELAY_PORT,
  tailscale: {
    dnsName: null,
    installed: false,
    peers: [],
    running: false,
    tailscaleIp: null,
  },
  tailscaleEnabled: true,
};

// oxlint-disable-next-line no-empty-function -- intentional no-op unsubscribe (dev stub)
const noop: Unsubscribe = () => {};

const devStub: BookmarkBridge = {
  captureImage: () => Promise.resolve(null),
  fetchPageMetadata: () => Promise.resolve(null),
  getConfig: () =>
    Promise.resolve({
      deviceName: "browser-dev",
      extensionPort: EXTENSION_WS_PORT,
      localRelayPort: 0,
      relayEnabled: false,
      relayPort: RELAY_PORT,
    }),
  getExtensionStatus: () => Promise.resolve({ clients: [], connected: 0 }),
  markIngestReady: () => Promise.resolve(),
  onExtensionStatus: () => noop,
  onSensorBatch: () => noop,
  onSyncPairingCompleted: () => noop,
  onSyncState: () => noop,
  openBackup: () => Promise.resolve({ error: "cancelled", ok: false }),
  registerEvoluOwnerId: () => Promise.resolve(false),
  resolveCover: () => Promise.resolve(null),
  resolveFavicon: () => Promise.resolve(null),
  saveBackup: () => Promise.resolve({ error: "cancelled", ok: false }),
  sendSensorBatchAck: () => Promise.resolve(),
  setThemeSource: () => Promise.resolve(),
  syncAddCustomRelay: () =>
    Promise.resolve({ error: "Available in desktop app only.", ok: false }),
  syncApprovePairingRequest: () => Promise.resolve(false),
  syncCancelPairingSession: () => Promise.resolve(),
  syncDeclinePairingRequest: () => Promise.resolve(),
  syncGetState: () => Promise.resolve(EMPTY_SYNC_SNAPSHOT),
  syncJoinLibrary: () =>
    Promise.resolve({ error: "Available in desktop app only.", ok: false }),
  syncPairNearby: () =>
    Promise.resolve({ error: "Available in desktop app only.", ok: false }),
  syncRefresh: () => Promise.resolve(EMPTY_SYNC_SNAPSHOT),
  syncRemoveCustomRelay: () => Promise.resolve(),
  syncRemovePairedPeer: () => Promise.resolve(),
  syncSetMdnsEnabled: () => Promise.resolve(),
  syncSetTailscaleEnabled: () => Promise.resolve(),
  syncStartPairingSession: () =>
    Promise.resolve({
      code: "0000 · 0000",
      expiresAt: new Date().toISOString(),
      pairingLink: "",
    }),
};

const BRIDGE_METHODS = [
  "captureImage",
  "fetchPageMetadata",
  "getConfig",
  "getExtensionStatus",
  "markIngestReady",
  "onExtensionStatus",
  "onSensorBatch",
  "onSyncPairingCompleted",
  "onSyncState",
  "openBackup",
  "registerEvoluOwnerId",
  "resolveCover",
  "resolveFavicon",
  "saveBackup",
  "sendSensorBatchAck",
  "setThemeSource",
  "syncAddCustomRelay",
  "syncApprovePairingRequest",
  "syncCancelPairingSession",
  "syncDeclinePairingRequest",
  "syncGetState",
  "syncJoinLibrary",
  "syncPairNearby",
  "syncRefresh",
  "syncRemoveCustomRelay",
  "syncRemovePairedPeer",
  "syncSetMdnsEnabled",
  "syncSetTailscaleEnabled",
  "syncStartPairingSession",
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
  const candidate: unknown = (window as unknown as { linkrove?: unknown })
    .linkrove;
  return isBookmarkBridge(candidate) ? candidate : devStub;
};
