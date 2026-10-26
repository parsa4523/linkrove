import { EXTENSION_WS_PORT } from "@bookmark/extension-protocol";

/** Max remembered applied actuator opIds (duplicate no-op guard). */
export const APPLIED_OP_IDS_MAX = 20;
/** chrome.alarms reconnect watchdog name. */
export const ALARM_NAME = "bmk-reconnect";
/** chrome.alarms reconnect watchdog period. */
export const ALARM_PERIOD_MINUTES = 1;
/** Coalescing window for bookmark sensor events. */
export const DEBOUNCE_MS = 500;
/** Fallback device name when nothing better is known. */
export const DEFAULT_DEVICE_NAME = "browser";
/** Keepalive ping interval. */
export const KEEPALIVE_INTERVAL_MS = 20_000;
/** Ring logger capacity surfaced in the popup. */
export const LOG_CAPACITY = 60;
/** No pong within this window -> force a reconnect. */
export const PING_STALE_MS = 45_000;
/** Bounded queue ceilings (drop-oldest). */
export const QUEUE_LIMITS = { maxBatches: 200, maxOps: 2000 };
/** Reconnect backoff: base * 2^attempt + jitter, capped at max. */
export const RECONNECT_BASE_MS = 1000;
export const RECONNECT_MAX_MS = 30_000;
/** storage.local keys. */
export const STORAGE_KEYS = {
  clientId: "bmk_client_id",
  deviceName: "bmk_device_name",
  lastAck: "bmk_last_ack",
  queue: "bmk_queue",
  status: "bmk_status",
  token: "bmk_token",
} as const;
/** Desktop gateway socket. */
export const WS_URL = `ws://127.0.0.1:${String(EXTENSION_WS_PORT)}`;
