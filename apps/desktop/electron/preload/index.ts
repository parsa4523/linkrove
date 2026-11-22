// Preload: exposes the typed `window.bookmark` API exactly per the IPC bridge
// contract in docs/implementation-notes.md. Wire payload types are mirrored
// locally so the preload bundle stays dependency-free (type-only code, no
// runtime imports besides `electron`).
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

export interface SensorCreated {
  readonly _tag: "created";
  readonly externalId: string;
  readonly happenedAt: string;
  readonly index: number;
  readonly parentExternalId: string | null;
  readonly title: string;
  readonly url: string | null;
}

export interface SensorUpdated {
  readonly _tag: "updated";
  readonly externalId: string;
  readonly happenedAt: string;
  readonly title: string;
  readonly url: string | null;
}

export interface SensorMoved {
  readonly _tag: "moved";
  readonly externalId: string;
  readonly happenedAt: string;
  readonly index: number;
  readonly parentExternalId: string | null;
}

export interface SensorRemoved {
  readonly _tag: "removed";
  readonly externalId: string;
  readonly happenedAt: string;
}

export type SensorOp =
  | SensorCreated
  | SensorMoved
  | SensorRemoved
  | SensorUpdated;

export interface SensorBatch {
  readonly _tag: "sensorBatch";
  readonly batchId: string;
  readonly browserClientId: string;
  readonly ops: SensorOp[];
  readonly v: 1;
}

export interface SensorBatchAck {
  readonly _tag: "sensorBatchAck";
  readonly batchId: string;
  readonly ok: boolean;
  readonly suppressedCount: number;
  readonly v: 1;
}

export interface ActuatorCreate {
  readonly _tag: "create";
  readonly index: number | null;
  readonly opId: string;
  readonly parentExternalId: string | null;
  readonly title: string;
  readonly url: string | null;
}

export interface ActuatorUpdate {
  readonly _tag: "update";
  readonly externalId: string;
  readonly opId: string;
  readonly title: string | null;
}

export interface ActuatorMove {
  readonly _tag: "move";
  readonly externalId: string;
  readonly index: number | null;
  readonly opId: string;
  readonly parentExternalId: string | null;
}

export interface ActuatorRemove {
  readonly _tag: "remove";
  readonly externalId: string;
  readonly opId: string;
}

export type ActuatorOp =
  | ActuatorCreate
  | ActuatorMove
  | ActuatorRemove
  | ActuatorUpdate;

export interface ActuatorBatch {
  readonly _tag: "actuatorBatch";
  readonly batchId: string;
  readonly ops: ActuatorOp[];
  readonly originClientId: string;
  readonly v: 1;
}

export interface OpAck {
  readonly _tag: "opAck";
  readonly batchId: string;
  readonly code: string | null;
  readonly externalId: string | null;
  readonly message: string | null;
  readonly ok: boolean;
  readonly opId: string;
  readonly v: 1;
}

export interface ParsedNode {
  readonly dateAdded?: number;
  readonly externalId: string;
  readonly index: number;
  readonly kind: "bookmark" | "collection" | "separator";
  readonly parentExternalId: string | null;
  readonly title: string;
  readonly url: string | null;
}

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

/** Mirrors PageMetadata from @bookmark/extension-protocol (preload stays
 * dependency-free; keep in lockstep). */
export interface PageMetadata {
  readonly description: string | null;
  readonly image: string | null;
  readonly logo: string | null;
  readonly title: string | null;
}

/** Mirrors ResolvedCover from electron/main/cover-resolver (preload stays
 * dependency-free; keep in lockstep). */
export interface ResolvedCover {
  readonly height: number | null;
  readonly ref: string;
  readonly source: "opengraph" | "screenshot" | "spotify" | "youtube";
  readonly width: number | null;
}

export type Unsubscribe = () => void;

export interface BookmarkPreload {
  readonly captureImage: (remoteUrl: string) => Promise<string | null>;
  readonly fetchPageMetadata: (url: string) => Promise<PageMetadata | null>;
  readonly getConfig: () => Promise<BookmarkConfigInfo>;
  readonly onExtensionStatus: (
    handler: (status: ExtensionStatus) => void
  ) => Unsubscribe;
  readonly onOpAck: (handler: (ack: OpAck) => void) => Unsubscribe;
  readonly onSensorBatch: (
    handler: (batch: SensorBatch) => void
  ) => Unsubscribe;
  readonly onSourceSnapshot: (
    handler: (snapshot: SourceSnapshot) => void
  ) => Unsubscribe;
  readonly registerEvoluOwnerId: (ownerId: string) => Promise<void>;
  readonly requestReingest: (sourceId: string) => Promise<void>;
  readonly resolveCover: (pageUrl: string) => Promise<ResolvedCover | null>;
  readonly rotatePairingToken: () => Promise<string>;
  readonly sendActuatorBatch: (batch: ActuatorBatch) => Promise<void>;
  readonly sendSensorBatchAck: (ack: SensorBatchAck) => Promise<void>;
  readonly setThemeSource: (
    theme: "dark" | "light" | "system"
  ) => Promise<void>;
}

const CHANNELS = {
  captureImage: "bookmark:captureImage",
  extensionStatus: "bookmark:extensionStatus",
  fetchPageMetadata: "bookmark:fetchPageMetadata",
  getConfig: "bookmark:getConfig",
  opAck: "bookmark:opAck",
  registerEvoluOwnerId: "bookmark:registerEvoluOwnerId",
  requestReingest: "bookmark:requestReingest",
  resolveCover: "bookmark:resolveCover",
  rotatePairingToken: "bookmark:rotatePairingToken",
  sendActuatorBatch: "bookmark:sendActuatorBatch",
  sendSensorBatchAck: "bookmark:sendSensorBatchAck",
  sensorBatch: "bookmark:sensorBatch",
  setThemeSource: "bookmark:setThemeSource",
  sourceSnapshot: "bookmark:sourceSnapshot",
} as const;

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
    ipcRenderer.invoke(CHANNELS.captureImage, remoteUrl) as Promise<
      string | null
    >,
  fetchPageMetadata: (url) =>
    ipcRenderer.invoke(
      CHANNELS.fetchPageMetadata,
      url
    ) as Promise<PageMetadata | null>,
  getConfig: () =>
    ipcRenderer.invoke(CHANNELS.getConfig) as Promise<BookmarkConfigInfo>,
  onExtensionStatus: (handler) => subscribe(CHANNELS.extensionStatus, handler),
  onOpAck: (handler) => subscribe(CHANNELS.opAck, handler),
  onSensorBatch: (handler) => subscribe(CHANNELS.sensorBatch, handler),
  onSourceSnapshot: (handler) => subscribe(CHANNELS.sourceSnapshot, handler),
  registerEvoluOwnerId: (ownerId) =>
    ipcRenderer.invoke(CHANNELS.registerEvoluOwnerId, ownerId) as Promise<void>,
  requestReingest: (sourceId) =>
    ipcRenderer.invoke(CHANNELS.requestReingest, sourceId) as Promise<void>,
  resolveCover: (pageUrl) =>
    ipcRenderer.invoke(
      CHANNELS.resolveCover,
      pageUrl
    ) as Promise<ResolvedCover | null>,
  rotatePairingToken: () =>
    ipcRenderer.invoke(CHANNELS.rotatePairingToken) as Promise<string>,
  sendActuatorBatch: (batch) =>
    ipcRenderer.invoke(CHANNELS.sendActuatorBatch, batch) as Promise<void>,
  sendSensorBatchAck: (ack) =>
    ipcRenderer.invoke(CHANNELS.sendSensorBatchAck, ack) as Promise<void>,
  setThemeSource: (theme) =>
    ipcRenderer.invoke(CHANNELS.setThemeSource, theme) as Promise<void>,
};

contextBridge.exposeInMainWorld("bookmark", api);

declare global {
  interface Window {
    readonly bookmark: BookmarkPreload;
  }
}
