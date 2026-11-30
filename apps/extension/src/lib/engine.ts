import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type { Browser, WireMessage } from "@bookmark/extension-protocol";
import { browser } from "wxt/browser";

import { createBadge, findBadgeApi } from "./badge.ts";
import type { Badge } from "./badge.ts";
import {
  SYNTHETIC_ROOT_IDS,
  chunkOps,
  computeTreeHash,
  createSensorCore,
  flattenBookmarkTree,
} from "./bookmarks-sensor.ts";
import type {
  BrowserBookmarkNodeLike,
  SensorCore,
} from "./bookmarks-sensor.ts";
import { detectBrowser } from "./browser-detect.ts";
import {
  ACK_TIMEOUT_MS,
  ALARM_NAME,
  ALARM_PERIOD_MINUTES,
  DEBOUNCE_MS,
  KEEPALIVE_INTERVAL_MS,
  LOG_CAPACITY,
  PING_STALE_MS,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  SNAPSHOT_CHUNK_SIZE,
  STORAGE_KEYS,
  WS_URL,
} from "./constants.ts";
import { createRingLogger } from "./logger.ts";
import type { LogEntry, RingLogger } from "./logger.ts";
import { isPopupMessage } from "./popup-protocol.ts";
import type { ExtensionStatus, PopupReply } from "./popup-protocol.ts";
import { ReconnectingSocket } from "./socket.ts";
import type {
  ClientHelloMessage,
  SensorBatchAckMessage,
  SensorBatchMessage,
  SensorCreatedMessage,
  ServerHelloMessage,
} from "./wire-types.ts";

interface EngineState {
  browserName: Browser | null;
  clientId: string | null;
  deviceName: string | null;
  lastError: string | null;
  lastPongAt: number | null;
  lastSyncedAt: string | null;
  lastSyncedKey: string | null;
  ownerId: string | null;
  paired: boolean;
  paused: boolean;
  profileAlias: string | null;
  socket: "closed" | "connecting" | "open";
  syncing: boolean;
}

type StoredBag = Record<string, unknown>;

interface PendingAck {
  readonly reject: (reason: Error) => void;
  readonly resolve: (ack: SensorBatchAckMessage) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const storage = {
  get: async (keys: string | string[]): Promise<StoredBag> =>
    (await browser.storage.local.get(keys)) as StoredBag,
  remove: async (key: string): Promise<void> => {
    await browser.storage.local.remove(key);
  },
  set: async (values: StoredBag): Promise<void> => {
    await browser.storage.local.set(values);
  },
};

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const syncKeyOf = (ownerId: string | null, treeHash: string): string =>
  `${ownerId ?? "local"}:${treeHash}`;

const resolveAncestorOps = async (
  parentId: string | undefined,
  happenedAt: string
): Promise<SensorCreatedMessage[]> => {
  const ancestors: SensorCreatedMessage[] = [];
  const visited = new Set<string>();
  let cursor = parentId;

  while (
    cursor !== undefined &&
    !SYNTHETIC_ROOT_IDS.has(cursor) &&
    !visited.has(cursor)
  ) {
    visited.add(cursor);
    try {
      // oxlint-disable-next-line no-await-in-loop -- walk ancestor chain upward
      const nodes = (await browser.bookmarks.get(
        cursor
      )) as readonly BrowserBookmarkNodeLike[];
      const [node] = nodes;
      if (node === undefined) {
        break;
      }
      const nextParent =
        node.parentId !== undefined && !SYNTHETIC_ROOT_IDS.has(node.parentId)
          ? node.parentId
          : null;
      ancestors.push({
        _tag: "created",
        externalId: node.id,
        happenedAt,
        index: node.index ?? 0,
        parentExternalId: nextParent,
        title: node.title ?? "",
        url: null,
      });
      cursor = node.parentId;
    } catch {
      break;
    }
  }
  return ancestors.toReversed();
};

/**
 * Extension engine: connects to the desktop gateway on localhost, auto-pairs
 * per profile, catches up via chunked `getTree()` on connect/owner change,
 * captures live `onCreated` bookmarks while online, and keepsalive + alarm.
 */
export class ExtensionEngine {
  private readonly badge: Badge;
  private readonly logger: RingLogger = createRingLogger(
    LOG_CAPACITY,
    (): string => new Date().toISOString()
  );
  private readonly pendingAcks = new Map<string, PendingAck>();
  private resyncRequested = false;
  private readonly sensor: SensorCore;
  private readonly socket: ReconnectingSocket;
  private readonly state: EngineState = {
    browserName: null,
    clientId: null,
    deviceName: null,
    lastError: null,
    lastPongAt: null,
    lastSyncedAt: null,
    lastSyncedKey: null,
    ownerId: null,
    paired: false,
    paused: false,
    profileAlias: null,
    socket: "closed",
    syncing: false,
  };
  private syncPromise: Promise<void> | null = null;

  constructor() {
    this.badge = createBadge(findBadgeApi());
    this.socket = new ReconnectingSocket({
      events: {
        onClose: (): void => {
          this.state.socket = "closed";
          this.state.paired = false;
          this.rejectAllPendingAcks("socket closed");
          void this.publishStatus();
        },
        onFrame: (message: WireMessage): void => {
          this.handleFrame(message);
        },
        onFrameError: (reason: string): void => {
          this.logger.error(`malformed frame: ${reason}`);
        },
        onOpen: (): void => {
          this.handleSocketOpen();
        },
      },
      jitter: (): number => Math.random(),
      timing: { baseDelayMs: RECONNECT_BASE_MS, maxDelayMs: RECONNECT_MAX_MS },
      url: WS_URL,
    });
    this.sensor = createSensorCore({
      browser: (): Browser | null => this.state.browserName,
      browserClientId: (): string | null =>
        this.state.paired && this.state.clientId !== null
          ? this.state.clientId
          : null,
      debounceMs: DEBOUNCE_MS,
      newBatchId: (): string => crypto.randomUUID(),
      onBatch: (batch: SensorBatchMessage): void => {
        void this.sendLiveBatch(batch);
      },
      scheduler: {
        delay: (delayMs: number, fire: () => void): void => {
          setTimeout(fire, delayMs);
        },
      },
    });
  }

  /** Registers every event listener and performs the initial connect. */
  start(): void {
    this.registerPopupBridge();
    this.registerAlarmWatchdog();
    this.registerBookmarkListeners();
    this.startKeepalive();
    void this.init();
  }

  // --- status snapshot + badge ---------------------------------------------

  private snapshot(): ExtensionStatus {
    return {
      browser: this.state.browserName,
      connected: this.state.socket === "open",
      deviceName: this.state.deviceName,
      lastError: this.state.lastError,
      lastSyncedAt: this.state.lastSyncedAt,
      paused: this.state.paused,
      socket: this.state.socket,
      syncing: this.state.syncing,
    };
  }

  private async publishStatus(): Promise<void> {
    const status = this.snapshot();
    await (status.paused ? this.badge.paused() : this.badge.clear());
    await storage.set({ [STORAGE_KEYS.status]: status });
  }

  // --- handshake + tree catch-up -------------------------------------------

  private clientHello(): ClientHelloMessage {
    return {
      _tag: "clientHello",
      browser: this.state.browserName ?? detectBrowser(navigator.userAgent),
      browserClientId: this.state.clientId,
      extensionId: browser.runtime.id,
      profileAlias: this.state.profileAlias ?? "default",
      protocolVersion: PROTOCOL_VERSION,
      v: PROTOCOL_VERSION,
    };
  }

  private rejectAllPendingAcks(reason: string): void {
    for (const [batchId, entry] of this.pendingAcks) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pendingAcks.delete(batchId);
    }
  }

  private sendBatchAwaitAck(
    batch: SensorBatchMessage
  ): Promise<SensorBatchAckMessage> {
    const { promise, reject, resolve } =
      Promise.withResolvers<SensorBatchAckMessage>();
    if (this.state.socket !== "open" || !this.state.paired) {
      reject(new Error("socket not ready"));
      return promise;
    }
    const timer = setTimeout(() => {
      this.pendingAcks.delete(batch.batchId);
      reject(new Error(`ack timeout for batch ${batch.batchId}`));
    }, ACK_TIMEOUT_MS);
    this.pendingAcks.set(batch.batchId, { reject, resolve, timer });
    if (!this.socket.sendFrame(batch)) {
      clearTimeout(timer);
      this.pendingAcks.delete(batch.batchId);
      reject(new Error(`failed to send batch ${batch.batchId}`));
    }
    return promise;
  }

  private async clearSyncKey(): Promise<void> {
    this.state.lastSyncedKey = null;
    await storage.remove(STORAGE_KEYS.lastSyncedKey);
  }

  private triggerTreeSync(force = false): Promise<void> {
    if (this.syncPromise !== null) {
      this.resyncRequested = true;
      return this.syncPromise;
    }
    const run = async (): Promise<void> => {
      try {
        do {
          this.resyncRequested = false;
          // oxlint-disable-next-line no-await-in-loop -- serial tree catch-up passes
          await this.performTreeSync(force);
        } while (
          this.resyncRequested &&
          this.state.socket === "open" &&
          this.state.paired
        );
      } finally {
        this.syncPromise = null;
      }
    };
    this.syncPromise = run();
    return this.syncPromise;
  }

  private async performTreeSync(force: boolean): Promise<void> {
    const { browserName } = this.state;
    const { clientId, ownerId } = this.state;
    if (
      browserName === null ||
      clientId === null ||
      !this.state.paired ||
      this.state.socket !== "open"
    ) {
      return;
    }

    this.state.syncing = true;
    this.state.lastError = null;
    await this.publishStatus();

    try {
      const roots =
        (await browser.bookmarks.getTree()) as readonly BrowserBookmarkNodeLike[];
      const happenedAt = new Date().toISOString();
      const ops = flattenBookmarkTree(roots, happenedAt);
      const treeHash = await computeTreeHash(ops);
      const nextKey = syncKeyOf(ownerId, treeHash);

      if (!force && nextKey === this.state.lastSyncedKey) {
        this.state.syncing = false;
        await this.publishStatus();
        return;
      }

      await this.clearSyncKey();
      const chunks = chunkOps(ops, SNAPSHOT_CHUNK_SIZE);
      let paused = false;

      for (const chunk of chunks) {
        const batch: SensorBatchMessage = {
          _tag: "sensorBatch",
          batchId: crypto.randomUUID(),
          browser: browserName,
          browserClientId: clientId,
          ops: chunk,
          v: PROTOCOL_VERSION,
        };
        // oxlint-disable-next-line no-await-in-loop -- preserve parent-before-child chunk order
        const ack = await this.sendBatchAwaitAck(batch);
        if (!ack.ok) {
          throw new Error(`batch ${batch.batchId} rejected by app`);
        }
        if (ack.paused === true) {
          paused = true;
          break;
        }
      }

      this.state.paused = paused;
      if (paused) {
        this.logger.info("sync paused in desktop app");
      } else {
        this.state.lastSyncedKey = nextKey;
        this.state.lastSyncedAt = new Date().toISOString();
        await storage.set({
          [STORAGE_KEYS.lastSyncedAt]: this.state.lastSyncedAt,
          [STORAGE_KEYS.lastSyncedKey]: nextKey,
        });
        this.logger.info(`tree synced (${String(ops.length)} items)`);
      }
    } catch (error) {
      const msg = describeError(error);
      this.state.lastError = msg;
      this.logger.error(`tree sync failed: ${msg}`);
    } finally {
      this.state.syncing = false;
      await this.publishStatus();
    }
  }

  private async sendLiveBatch(batch: SensorBatchMessage): Promise<void> {
    if (this.syncPromise !== null) {
      // Tree sync is already in flight; flag a follow-up check instead of
      // racing an incremental batch ahead of parent chunks.
      this.resyncRequested = true;
      return;
    }
    try {
      await this.clearSyncKey();
      const ack = await this.sendBatchAwaitAck(batch);
      this.state.paused = ack.paused === true;
      if (ack.ok && ack.paused !== true) {
        this.state.lastSyncedAt = new Date().toISOString();
        await storage.set({
          [STORAGE_KEYS.lastSyncedAt]: this.state.lastSyncedAt,
        });
        this.logger.info(`captured ${String(batch.ops.length)} item(s)`);
      }
    } catch (error) {
      this.logger.error(`live capture failed: ${describeError(error)}`);
    } finally {
      await this.publishStatus();
    }
  }

  // --- server frames ---------------------------------------------------------

  private handleSensorBatchAck(message: SensorBatchAckMessage): void {
    const entry = this.pendingAcks.get(message.batchId);
    if (entry === undefined) {
      return;
    }
    clearTimeout(entry.timer);
    this.pendingAcks.delete(message.batchId);
    entry.resolve(message);
  }

  private async handleServerHello(message: ServerHelloMessage): Promise<void> {
    this.state.clientId = message.browserClientId;
    this.state.deviceName = message.deviceName;
    this.state.ownerId = message.ownerId;
    this.state.paired = true;
    this.state.lastError = null;
    await storage.set({
      [STORAGE_KEYS.clientId]: message.browserClientId,
      ...(message.deviceName === null
        ? {}
        : { [STORAGE_KEYS.deviceName]: message.deviceName }),
    });
    this.logger.info(`connected — client ${message.browserClientId}`);
    await this.triggerTreeSync();
  }

  private handleFrame(message: WireMessage): void {
    switch (message._tag) {
      case "ping": {
        this.socket.sendFrame({
          _tag: "pong",
          t: message.t,
          v: PROTOCOL_VERSION,
        });
        break;
      }
      case "pong": {
        this.state.lastPongAt = Date.now();
        break;
      }
      case "sensorBatchAck": {
        this.handleSensorBatchAck(message);
        break;
      }
      case "serverHello": {
        void this.handleServerHello(message);
        break;
      }
      default: {
        this.logger.error(`unexpected ${message._tag} frame from server`);
      }
    }
  }

  // --- socket + bookmark events ---------------------------------------------

  private handleSocketOpen(): void {
    this.state.socket = "open";
    this.state.lastPongAt = Date.now();
    this.logger.info("socket open — sending hello");
    this.socket.sendFrame(this.clientHello());
    void this.publishStatus();
  }

  private async handleBookmarkCreated(
    id: string,
    node: BrowserBookmarkNodeLike
  ): Promise<void> {
    if (node.url === undefined) {
      return;
    }
    // Invalidate cached treeHash even if offline or busy so next sync catches up.
    await this.clearSyncKey();
    if (this.state.socket !== "open" || !this.state.paired) {
      return;
    }
    if (this.syncPromise !== null) {
      this.resyncRequested = true;
      return;
    }
    const happenedAt = new Date().toISOString();
    const ancestors = await resolveAncestorOps(node.parentId, happenedAt);
    const parentExternalId =
      node.parentId !== undefined && !SYNTHETIC_ROOT_IDS.has(node.parentId)
        ? node.parentId
        : null;
    this.sensor.pushCreated([
      ...ancestors,
      {
        _tag: "created",
        externalId: id,
        happenedAt,
        index: node.index ?? 0,
        parentExternalId,
        title: node.title ?? "",
        url: node.url,
      },
    ]);
  }

  private registerBookmarkListeners(): void {
    browser.bookmarks.onCreated.addListener((id, node) => {
      void this.handleBookmarkCreated(id, node as BrowserBookmarkNodeLike);
    });
  }

  // --- popup bridge ----------------------------------------------------------

  private replyFor(error: string | null): PopupReply {
    const logs: LogEntry[] = this.logger.entries();
    return { error, logs, ok: error === null, status: this.snapshot() };
  }

  private registerPopupBridge(): void {
    browser.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
      if (!isPopupMessage(raw)) {
        sendResponse({
          error: "unknown message",
          logs: [],
          ok: false,
          status: null,
        });
        return;
      }
      if (raw.kind === "bmkSyncNow") {
        void this.triggerTreeSync(true);
      }
      sendResponse(this.replyFor(null));
    });
  }

  // --- keepalive + alarm watchdog -------------------------------------------

  private startKeepalive(): void {
    setInterval(() => {
      if (this.socket.state !== "open") {
        return;
      }
      const now = Date.now();
      const lastPong = this.state.lastPongAt;
      if (lastPong !== null && now - lastPong > PING_STALE_MS) {
        this.state.lastError = "keepalive timeout";
        this.logger.error("keepalive timeout — reopening socket");
        this.socket.reopen();
        return;
      }
      this.socket.sendFrame({ _tag: "ping", t: now, v: PROTOCOL_VERSION });
    }, KEEPALIVE_INTERVAL_MS);
  }

  private registerAlarmWatchdog(): void {
    browser.alarms.create(ALARM_NAME, {
      periodInMinutes: ALARM_PERIOD_MINUTES,
    });
    browser.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name !== ALARM_NAME) {
        return;
      }
      if (this.socket.state === "open" || this.socket.state === "connecting") {
        return;
      }
      this.logger.info("alarm watchdog reconnecting");
      this.socket.open();
    });
  }

  // --- init ------------------------------------------------------------------

  private async init(): Promise<void> {
    this.state.browserName = detectBrowser(navigator.userAgent);
    try {
      const bag = await storage.get([
        STORAGE_KEYS.clientId,
        STORAGE_KEYS.deviceName,
        STORAGE_KEYS.lastSyncedAt,
        STORAGE_KEYS.lastSyncedKey,
        STORAGE_KEYS.profileAlias,
      ]);
      this.state.clientId = readString(bag[STORAGE_KEYS.clientId]);
      this.state.deviceName = readString(bag[STORAGE_KEYS.deviceName]);
      this.state.lastSyncedAt = readString(bag[STORAGE_KEYS.lastSyncedAt]);
      this.state.lastSyncedKey = readString(bag[STORAGE_KEYS.lastSyncedKey]);
      let profileAlias = readString(bag[STORAGE_KEYS.profileAlias]);
      if (profileAlias === null || profileAlias === "") {
        profileAlias = crypto.randomUUID();
        await storage.set({ [STORAGE_KEYS.profileAlias]: profileAlias });
      }
      this.state.profileAlias = profileAlias;
    } catch (error) {
      this.logger.error(`init failed: ${describeError(error)}`);
    }
    this.logger.info("engine up");
    this.socket.open();
    await this.publishStatus();
  }
}
