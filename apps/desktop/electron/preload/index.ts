// Preload: exposes the typed `window.bookmark` API exactly per the IPC bridge
// contract in docs/implementation-notes.md. Wire payload types come from
// @bookmark/extension-protocol via type-only imports (erased at compile, so
// the bundle stays runtime-dependency-free). Desktop-owned contracts
// (config info, extension status, resolved cover) stay local — they have no
// protocol-package home.
import type {
  ActuatorBatchMessage,
  OpAckMessage,
  PageMetadata,
  SensorBatchAckMessage,
  SensorBatchMessage,
} from "@bookmark/extension-protocol";
import type { ParsedNode } from "@bookmark/ingest/parsers";
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

import { IPC_CHANNELS } from "../main/ipc-channels";

export interface SourceSnapshot {
  readonly browser: string;
  readonly nodes: ParsedNode[];
  readonly parsedAt: string;
  readonly profile: string;
  readonly sourceId: string;
}

export interface ExtensionStatus {
  readonly connected: number;
}

export interface BookmarkConfigInfo {
  readonly deviceName: string;
  readonly extensionPort: number;
  readonly hasPairingToken: boolean;
  readonly relayEnabled: boolean;
  readonly relayPort: number;
}

/** Mirrors ResolvedCover from electron/main/cover-resolver (desktop-owned
 * contract; keep in lockstep). */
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

export interface BookmarkPreload {
  readonly captureImage: (remoteUrl: string) => Promise<string | null>;
  readonly fetchPageMetadata: (url: string) => Promise<PageMetadata | null>;
  readonly getConfig: () => Promise<BookmarkConfigInfo>;
  readonly onExtensionStatus: (
    handler: (status: ExtensionStatus) => void
  ) => Unsubscribe;
  readonly onOpAck: (handler: (ack: OpAckMessage) => void) => Unsubscribe;
  readonly onSensorBatch: (
    handler: (batch: SensorBatchMessage) => void
  ) => Unsubscribe;
  readonly onSourceSnapshot: (
    handler: (snapshot: SourceSnapshot) => void
  ) => Unsubscribe;
  readonly registerEvoluOwnerId: (ownerId: string) => Promise<void>;
  readonly requestReingest: (sourceId: string) => Promise<void>;
  readonly resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
  readonly resolveFavicon: (
    input: ResolveFaviconRequest
  ) => Promise<string | null>;
  readonly rotatePairingToken: () => Promise<string>;
  readonly sendActuatorBatch: (batch: ActuatorBatchMessage) => Promise<void>;
  readonly sendSensorBatchAck: (ack: SensorBatchAckMessage) => Promise<void>;
  readonly setThemeSource: (
    theme: "dark" | "light" | "system"
  ) => Promise<void>;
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

const api: BookmarkPreload = {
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
  onExtensionStatus: (handler) =>
    subscribe(IPC_CHANNELS.extensionStatus, handler),
  onOpAck: (handler) => subscribe(IPC_CHANNELS.opAck, handler),
  onSensorBatch: (handler) => subscribe(IPC_CHANNELS.sensorBatch, handler),
  onSourceSnapshot: (handler) =>
    subscribe(IPC_CHANNELS.sourceSnapshot, handler),
  registerEvoluOwnerId: (ownerId) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.registerEvoluOwnerId,
      ownerId
    ) as Promise<void>,
  requestReingest: (sourceId) =>
    ipcRenderer.invoke(IPC_CHANNELS.requestReingest, sourceId) as Promise<void>,
  resolveCover: (pageUrl) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.resolveCover,
      pageUrl
    ) as Promise<ResolvedCover | null>,
  resolveFavicon: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.resolveFavicon, input) as Promise<
      string | null
    >,
  rotatePairingToken: () =>
    ipcRenderer.invoke(IPC_CHANNELS.rotatePairingToken) as Promise<string>,
  sendActuatorBatch: (batch) =>
    ipcRenderer.invoke(IPC_CHANNELS.sendActuatorBatch, batch) as Promise<void>,
  sendSensorBatchAck: (ack) =>
    ipcRenderer.invoke(IPC_CHANNELS.sendSensorBatchAck, ack) as Promise<void>,
  setThemeSource: (theme) =>
    ipcRenderer.invoke(IPC_CHANNELS.setThemeSource, theme) as Promise<void>,
};

contextBridge.exposeInMainWorld("bookmark", api);

declare global {
  interface Window {
    readonly bookmark: BookmarkPreload;
  }
}
