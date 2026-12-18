// Preload: exposes the typed `window.linkrove` API. Wire payload and main
// contract types come from type-only imports (erased at compile, so the CJS
// sandboxed preload bundle stays runtime-dependency-free).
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
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

import type { OpenBackupResult, SaveBackupResult } from "../main/backup-ipc";
import type { ResolvedCover as MainResolvedCover } from "../main/cover-resolver";
import type { ResolveFaviconInput } from "../main/favicon-resolver";
import { IPC_CHANNELS } from "../main/ipc-channels";

export interface ConnectedExtension {
  readonly browser: Browser;
  readonly browserClientId: string;
  readonly profileAlias: string;
}

export interface ExtensionStatus {
  readonly clients: readonly ConnectedExtension[];
  readonly connected: number;
}

export interface BookmarkConfigInfo {
  readonly deviceName: string;
  readonly extensionPort: number;
  readonly localRelayPort: number;
  readonly relayEnabled: boolean;
  readonly relayPort: number;
}

export type ResolvedCover = MainResolvedCover;

export type ResolveFaviconRequest = ResolveFaviconInput;

export type IpcActionResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly error: string; readonly ok: false };

export type IpcSaveBackupResult = SaveBackupResult;

export type IpcOpenBackupResult = OpenBackupResult;

export type Unsubscribe = () => void;

export interface LinkrovePreload {
  readonly captureImage: (remoteUrl: string) => Promise<string | null>;
  readonly fetchPageMetadata: (url: string) => Promise<PageMetadata | null>;
  readonly getConfig: () => Promise<BookmarkConfigInfo>;
  readonly getExtensionStatus: () => Promise<ExtensionStatus>;
  readonly markIngestReady: () => Promise<void>;
  readonly onExtensionStatus: (
    handler: (status: ExtensionStatus) => void
  ) => Unsubscribe;
  readonly onSensorBatch: (
    handler: (batch: SensorBatchMessage) => void
  ) => Unsubscribe;
  readonly onSyncPairingCompleted: (
    handler: (event: PairingCompletedEvent) => void
  ) => Unsubscribe;
  readonly onSyncState: (
    handler: (snapshot: SyncSnapshot) => void
  ) => Unsubscribe;
  readonly openBackup: () => Promise<IpcOpenBackupResult>;
  readonly registerEvoluOwnerId: (ownerId: string) => Promise<boolean>;
  readonly resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
  readonly resolveFavicon: (
    input: ResolveFaviconRequest
  ) => Promise<string | null>;
  readonly saveBackup: (text: string) => Promise<IpcSaveBackupResult>;
  readonly sendSensorBatchAck: (ack: SensorBatchAckMessage) => Promise<void>;
  readonly setThemeSource: (
    theme: "dark" | "light" | "system"
  ) => Promise<void>;
  readonly syncAddCustomRelay: (
    url: string
  ) => Promise<IpcActionResult<CustomRelayRecord>>;
  readonly syncApprovePairingRequest: (input: {
    readonly ownerId: string;
    readonly ownerMnemonic: string;
    readonly requestId: string;
  }) => Promise<boolean>;
  readonly syncCancelPairingSession: () => Promise<void>;
  readonly syncDeclinePairingRequest: (requestId: string) => Promise<void>;
  readonly syncGetState: () => Promise<SyncSnapshot>;
  readonly syncJoinLibrary: (
    input: string
  ) => Promise<IpcActionResult<JoinLibraryResult>>;
  readonly syncPairNearby: (
    peerId: string
  ) => Promise<IpcActionResult<InitiateNearbyPairingResult>>;
  readonly syncRefresh: () => Promise<SyncSnapshot>;
  readonly syncRemoveCustomRelay: (id: string) => Promise<void>;
  readonly syncRemovePairedPeer: (peerId: string) => Promise<void>;
  readonly syncSetMdnsEnabled: (enabled: boolean) => Promise<void>;
  readonly syncSetTailscaleEnabled: (enabled: boolean) => Promise<void>;
  readonly syncStartPairingSession: (input: {
    readonly ownerId: string;
    readonly ownerMnemonic: string;
  }) => Promise<ActivePairingSessionView>;
}

const subscribe = <T>(
  channel: string,
  handler: (payload: T) => void
): Unsubscribe => {
  const listener = (_event: IpcRendererEvent, payload: T): void => {
    handler(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.off(channel, listener);
  };
};

const api: LinkrovePreload = {
  captureImage: (remoteUrl) =>
    ipcRenderer.invoke(IPC_CHANNELS.captureImage, remoteUrl) as Promise<
      string | null
    >,
  fetchPageMetadata: (url) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.fetchPageMetadata,
      url
    ) as Promise<PageMetadata | null>,
  getConfig: () =>
    ipcRenderer.invoke(IPC_CHANNELS.getConfig) as Promise<BookmarkConfigInfo>,
  getExtensionStatus: () =>
    ipcRenderer.invoke(
      IPC_CHANNELS.getExtensionStatus
    ) as Promise<ExtensionStatus>,
  markIngestReady: () =>
    ipcRenderer.invoke(IPC_CHANNELS.markIngestReady) as Promise<void>,
  onExtensionStatus: (handler) =>
    subscribe(IPC_CHANNELS.extensionStatus, handler),
  onSensorBatch: (handler) => subscribe(IPC_CHANNELS.sensorBatch, handler),
  onSyncPairingCompleted: (handler) =>
    subscribe(IPC_CHANNELS.syncPairingCompleted, handler),
  onSyncState: (handler) => subscribe(IPC_CHANNELS.syncState, handler),
  openBackup: () =>
    ipcRenderer.invoke(IPC_CHANNELS.openBackup) as Promise<IpcOpenBackupResult>,
  registerEvoluOwnerId: (ownerId) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.registerEvoluOwnerId,
      ownerId
    ) as Promise<boolean>,
  resolveCover: (pageUrl) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.resolveCover,
      pageUrl
    ) as Promise<ResolvedCover | null>,
  resolveFavicon: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.resolveFavicon, input) as Promise<
      string | null
    >,
  saveBackup: (text) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.saveBackup,
      text
    ) as Promise<IpcSaveBackupResult>,
  sendSensorBatchAck: (ack) =>
    ipcRenderer.invoke(IPC_CHANNELS.sendSensorBatchAck, ack) as Promise<void>,
  setThemeSource: (theme) =>
    ipcRenderer.invoke(IPC_CHANNELS.setThemeSource, theme) as Promise<void>,
  syncAddCustomRelay: (url) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncAddCustomRelay, url) as Promise<
      IpcActionResult<CustomRelayRecord>
    >,
  syncApprovePairingRequest: (input) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.syncApprovePairingRequest,
      input
    ) as Promise<boolean>,
  syncCancelPairingSession: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncCancelPairingSession) as Promise<void>,
  syncDeclinePairingRequest: (requestId) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.syncDeclinePairingRequest,
      requestId
    ) as Promise<void>,
  syncGetState: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncGetState) as Promise<SyncSnapshot>,
  syncJoinLibrary: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncJoinLibrary, input) as Promise<
      IpcActionResult<JoinLibraryResult>
    >,
  syncPairNearby: (peerId) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncPairNearby, peerId) as Promise<
      IpcActionResult<InitiateNearbyPairingResult>
    >,
  syncRefresh: () =>
    ipcRenderer.invoke(IPC_CHANNELS.syncRefresh) as Promise<SyncSnapshot>,
  syncRemoveCustomRelay: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.syncRemoveCustomRelay, id) as Promise<void>,
  syncRemovePairedPeer: (peerId) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.syncRemovePairedPeer,
      peerId
    ) as Promise<void>,
  syncSetMdnsEnabled: (enabled) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.syncSetMdnsEnabled,
      enabled
    ) as Promise<void>,
  syncSetTailscaleEnabled: (enabled) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.syncSetTailscaleEnabled,
      enabled
    ) as Promise<void>,
  syncStartPairingSession: (input) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.syncStartPairingSession,
      input
    ) as Promise<ActivePairingSessionView>,
};

contextBridge.exposeInMainWorld("linkrove", api);

declare global {
  interface Window {
    readonly linkrove: LinkrovePreload;
  }
}
