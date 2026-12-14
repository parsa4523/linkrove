import type { LogEntry } from "./logger.ts";
import type { SocketState } from "./socket.ts";

/** Snapshot the background persists to storage.local for the popup. */
export interface ExtensionStatus {
  browser: string | null;
  connected: boolean;
  deviceName: string | null;
  lastError: string | null;
  lastSyncedAt: string | null;
  paused: boolean;
  socket: SocketState;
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

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isSocketState = (value: unknown): value is SocketState =>
  value === "closed" || value === "connecting" || value === "open";

const isLogEntry = (value: unknown): value is LogEntry => {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.at === "string" &&
    typeof value.id === "number" &&
    (value.level === "debug" ||
      value.level === "error" ||
      value.level === "info") &&
    typeof value.message === "string"
  );
};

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
  return (
    isNullableString(value.browser) &&
    typeof value.connected === "boolean" &&
    isNullableString(value.deviceName) &&
    isNullableString(value.lastError) &&
    isNullableString(value.lastSyncedAt) &&
    typeof value.paused === "boolean" &&
    isSocketState(value.socket) &&
    typeof value.syncing === "boolean"
  );
};

export const isPopupReply = (value: unknown): value is PopupReply => {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isNullableString(value.error) &&
    Array.isArray(value.logs) &&
    value.logs.every((entry) => isLogEntry(entry)) &&
    typeof value.ok === "boolean" &&
    (value.status === null || isExtensionStatus(value.status))
  );
};
