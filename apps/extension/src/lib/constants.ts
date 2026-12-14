import { EXTENSION_WS_PORT } from "@bookmark/extension-protocol";

/** chrome.alarms reconnect watchdog name. */
export const ALARM_NAME = "bmk-reconnect";
/** chrome.alarms reconnect watchdog period. */
export const ALARM_PERIOD_MINUTES = 1;
/** Trailing coalescing window for live bookmark creations. */
export const DEBOUNCE_MS = 400;
/** Max wait before flushing continuous live bookmark creation bursts. */
export const DEBOUNCE_MAX_WAIT_MS = 2000;
/** Keepalive ping interval. */
export const KEEPALIVE_INTERVAL_MS = 20_000;
/** Ring logger capacity surfaced in the popup. */
export const LOG_CAPACITY = 60;
/** No pong within this window -> force a reconnect. */
export const PING_STALE_MS = 45_000;
/** Reconnect backoff: base * 2^attempt + jitter, capped at max. */
export const RECONNECT_BASE_MS = 1000;
export const RECONNECT_MAX_MS = 30_000;
/** Max ops per SensorBatch chunk during getTree() catch-up or live bursts. */
export const SNAPSHOT_CHUNK_SIZE = 200;
/** Timeout waiting for a chunk ack before aborting a tree sync pass. */
export const ACK_TIMEOUT_MS = 15_000;
/** storage.local keys. */
export const STORAGE_KEYS = {
  clientId: "bmk_client_id",
  deviceName: "bmk_device_name",
  lastSyncedAt: "bmk_last_synced_at",
  lastSyncedKey: "bmk_last_synced_key",
  paused: "bmk_paused",
  profileAlias: "bmk_profile_alias",
  status: "bmk_status",
} as const;
/** Desktop gateway socket. */
export const WS_URL = `ws://127.0.0.1:${String(EXTENSION_WS_PORT)}`;
