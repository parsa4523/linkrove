import type { LogEntry } from "./logger.ts";

export type SocketStateLabel = "closed" | "connecting" | "open";

/** Snapshot the background persists to storage.local for the popup. */
export interface ExtensionStatus {
  browser: string | null;
  connected: boolean;
  degraded: boolean;
  deviceName: string | null;
  droppedBatches: number;
  inflightBatches: number;
  lastAckedBatchId: string | null;
  lastError: string | null;
  paired: boolean;
  queueBatches: number;
  queueOps: number;
  socket: SocketStateLabel;
}

export interface PopupGetStateMessage {
  kind: "bmkGetState";
}

export interface PopupPairMessage {
  kind: "bmkPair";
  token: string;
}

export type PopupMessage = PopupGetStateMessage | PopupPairMessage;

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
  if (value.kind === "bmkGetState") {
    return true;
  }
  return value.kind === "bmkPair" && typeof value.token === "string";
};

export const isExtensionStatus = (value: unknown): value is ExtensionStatus => {
  if (!isRecord(value)) {
    return false;
  }
  const record: UnknownRecord = value;
  return (
    typeof record.connected === "boolean" &&
    typeof record.degraded === "boolean" &&
    typeof record.paired === "boolean" &&
    typeof record.queueBatches === "number"
  );
};
