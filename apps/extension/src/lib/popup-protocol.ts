import type { LogEntry } from "./logger.ts";

export type SocketStateLabel = "closed" | "connecting" | "open";

/** Snapshot the background persists to storage.local for the popup. */
export interface ExtensionStatus {
  browser: string | null;
  connected: boolean;
  deviceName: string | null;
  lastError: string | null;
  lastSyncedAt: string | null;
  paused: boolean;
  socket: SocketStateLabel;
  syncing: boolean;
}

export interface PopupGetStateMessage {
  kind: "bmkGetState";
}

export interface PopupSyncNowMessage {
  kind: "bmkSyncNow";
}

export type PopupMessage = PopupGetStateMessage | PopupSyncNowMessage;

/** Uniform reply shape for every popup message. */
export interface PopupReply {
  error: string | null;
  logs: LogEntry[];
  ok: boolean;
  status: ExtensionStatus | null;
}

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null;

export const isPopupMessage = (value: unknown): value is PopupMessage => {
  if (!isRecord(value)) {
    return false;
  }
  return value.kind === "bmkGetState" || value.kind === "bmkSyncNow";
};

export const isExtensionStatus = (value: unknown): value is ExtensionStatus => {
  if (!isRecord(value)) {
    return false;
  }
  const record: UnknownRecord = value;
  return (
    typeof record.connected === "boolean" &&
    typeof record.paused === "boolean" &&
    typeof record.syncing === "boolean" &&
    typeof record.socket === "string"
  );
};
