import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type { WireMessage } from "@bookmark/extension-protocol";
import { browser } from "wxt/browser";

import { createActuator } from "./actuator.ts";
import type { Actuator, BookmarksApi } from "./actuator.ts";
import { createBadge, findBadgeApi } from "./badge.ts";
import type { Badge } from "./badge.ts";
import { createSensorCore } from "./bookmarks-sensor.ts";
import type { CreatedEvent, SensorCore } from "./bookmarks-sensor.ts";
import { detectBrowser } from "./browser-detect.ts";
import {
  ALARM_NAME,
  ALARM_PERIOD_MINUTES,
  DEBOUNCE_MS,
  DEFAULT_DEVICE_NAME,
  KEEPALIVE_INTERVAL_MS,
  LOG_CAPACITY,
  PING_STALE_MS,
  QUEUE_LIMITS,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  STORAGE_KEYS,
  WS_URL,
} from "./constants.ts";
import { createRingLogger } from "./logger.ts";
import type { LogEntry, RingLogger } from "./logger.ts";
import { isPopupMessage } from "./popup-protocol.ts";
import type { ExtensionStatus, PopupReply } from "./popup-protocol.ts";
import { BatchQueue } from "./queue.ts";
import type { QueueStorage } from "./queue.ts";
import { ReconnectingSocket } from "./socket.ts";
import type {
  ActuatorBatchMessage as ActuatorBatch,
  ClientHelloMessage as ClientHello,
  PairAcceptedMessage as PairAccepted,
  PairRejectedMessage as PairRejected,
  ReplayRequestMessage as ReplayRequest,
  SensorBatchAckMessage as SensorBatchAck,
  SensorBatchMessage as SensorBatch,
  ServerHelloMessage as ServerHello,
} from "./wire-types.ts";

interface EngineState {
  browserName: string | null;
  clientId: string | null;
  deviceName: string | null;
  lastAckedBatchId: string | null;
  lastError: string | null;
  lastPongAt: number | null;
  paired: boolean;
  socket: "closed" | "connecting" | "open";
  token: string | null;
}

type StoredBag = Record<string, unknown>;

interface BookmarkNodeLike {
  index?: number;
  parentId?: string;
  title: string;
  url?: string;
}

interface BookmarkChangeLike {
  title: string;
  url?: string;
}

const engineStorage: QueueStorage = {
  get: async (key: string): Promise<unknown> => {
    const bag = await browser.storage.local.get(key);
    const raw: unknown = bag[key];
    return raw;
  },
  set: async (key: string, value: unknown): Promise<void> => {
    await browser.storage.local.set({ [key]: value });
  },
};

const bookmarksApi: BookmarksApi = {
  create: (details) => browser.bookmarks.create(details),
  get: (id) => browser.bookmarks.get(id),
  getTree: () => browser.bookmarks.getTree(),
  move: (id, destination) => browser.bookmarks.move(id, destination),
  remove: (id) => browser.bookmarks.remove(id),
  removeTree: (id) => browser.bookmarks.removeTree(id),
  update: (id, changes) => browser.bookmarks.update(id, changes),
};

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const toCreatedEvent = (id: string, node: BookmarkNodeLike): CreatedEvent => ({
  externalId: id,
  index: typeof node.index === "number" ? node.index : -1,
  parentExternalId: node.parentId ?? null,
  title: node.title,
  url: node.url ?? null,
});

const countOps = (batches: SensorBatch[]): number =>
  batches.reduce((sum, batch) => sum + batch.ops.length, 0);

/**
 * The whole extension engine: reconnecting socket + pairing, sensor batching,
 * bounded offline queue with replay, actuator application, keepalive and the
 * popup bridge. Constructed (only) from the background entrypoint's main().
 */
export class ExtensionEngine {
  private readonly actuator: Actuator;
  private readonly badge: Badge;
  private readonly inflight = new Map<string, SensorBatch>();
  private readonly logger: RingLogger = createRingLogger(
    LOG_CAPACITY,
    (): string => new Date().toISOString()
  );
  private pairAttempted = false;
  private readonly queue: BatchQueue;
  private readonly sensor: SensorCore;
  private readonly socket: ReconnectingSocket;
  private readonly state: EngineState = {
    browserName: null,
    clientId: null,
    deviceName: null,
    lastAckedBatchId: null,
    lastError: null,
    lastPongAt: null,
    paired: false,
    socket: "closed",
    token: null,
  };

  constructor() {
    this.queue = new BatchQueue({
      limits: QUEUE_LIMITS,
      storage: engineStorage,
      storageKey: STORAGE_KEYS.queue,
    });
    this.badge = createBadge(findBadgeApi());
    this.socket = new ReconnectingSocket({
      events: {
        onClose: (): void => {
          this.state.socket = "closed";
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
      browserClientId: (): string | null =>
        this.state.paired && this.state.clientId !== null
          ? this.state.clientId
          : null,
      debounceMs: DEBOUNCE_MS,
      newBatchId: (): string => crypto.randomUUID(),
      nowIso: (): string => new Date().toISOString(),
      onBatch: (batch: SensorBatch): void => {
        void this.ingestBatch(batch);
      },
      scheduler: {
        delay: (delayMs: number, fire: () => void): void => {
          setTimeout(fire, delayMs);
        },
      },
    });
    this.actuator = createActuator({
      api: bookmarksApi,
      isOwnOrigin: (originClientId: string): boolean =>
        this.state.clientId !== null && originClientId === this.state.clientId,
      onAck: (ack): void => {
        this.socket.sendFrame(ack);
      },
      onLog: (message: string): void => {
        this.logger.info(message);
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
      degraded: this.queue.state.degraded,
      deviceName: this.state.deviceName,
      droppedBatches: this.queue.state.droppedBatches,
      inflightBatches: this.inflight.size,
      lastAckedBatchId: this.state.lastAckedBatchId,
      lastError: this.state.lastError,
      paired: this.state.paired,
      queueBatches: this.queue.state.batches.length,
      queueOps: countOps(this.queue.state.batches),
      socket: this.state.socket,
    };
  }

  private async applyBadge(status: ExtensionStatus): Promise<void> {
    if (status.paired && status.degraded) {
      await this.badge.degraded(status.queueBatches);
      return;
    }
    if (status.paired) {
      await this.badge.clear();
      return;
    }
    await this.badge.unpaired();
  }

  private async publishStatus(): Promise<void> {
    const status = this.snapshot();
    await this.applyBadge(status);
    await engineStorage.set(STORAGE_KEYS.status, status);
  }

  // --- outgoing frames -------------------------------------------------------

  private resolveDeviceName(): string {
    const stored = this.state.deviceName;
    if (stored !== null && stored.length > 0) {
      return stored;
    }
    const { platform } = navigator;
    if (platform.length > 0) {
      return platform;
    }
    return DEFAULT_DEVICE_NAME;
  }

  private clientHello(): ClientHello {
    return {
      _tag: "clientHello",
      browser: detectBrowser(navigator.userAgent),
      browserClientId: this.state.clientId,
      extensionId: browser.runtime.id,
      lastAckedBatchId: this.state.lastAckedBatchId,
      pairingToken: this.state.token,
      profileAlias: "default",
      protocolVersion: PROTOCOL_VERSION,
      v: PROTOCOL_VERSION,
    };
  }

  private sendPairRequest(): void {
    const { token } = this.state;
    if (token === null) {
      return;
    }
    this.pairAttempted = true;
    const sent = this.socket.sendFrame({
      _tag: "pairRequest",
      deviceName: this.resolveDeviceName(),
      pairingToken: token,
      v: PROTOCOL_VERSION,
    });
    if (!sent) {
      this.logger.error("socket closed before pairRequest was sent");
    }
  }

  private async submitPairingToken(token: string): Promise<void> {
    this.state.token = token;
    this.state.lastError = null;
    this.pairAttempted = false;
    await engineStorage.set(STORAGE_KEYS.token, token);
    this.logger.info("pairing token stored");
    if (this.socket.state === "open") {
      this.sendPairRequest();
    }
    await this.publishStatus();
  }

  // --- queue -> socket -------------------------------------------------------

  private async flushQueue(): Promise<void> {
    while (this.state.socket === "open" && this.state.paired) {
      const batch = this.queue.peekOldest();
      if (batch === null) {
        break;
      }
      if (!this.socket.sendFrame(batch)) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- batches must flush strictly in order
      const taken = await this.queue.takeOldest();
      if (taken !== null) {
        this.inflight.set(taken.batchId, taken);
      }
    }
    await this.publishStatus();
  }

  private async ingestBatch(batch: SensorBatch): Promise<void> {
    const sentLive =
      this.state.socket === "open" &&
      this.state.paired &&
      this.socket.sendFrame(batch);
    if (sentLive) {
      this.inflight.set(batch.batchId, batch);
      await this.publishStatus();
      return;
    }
    await this.queue.enqueue(batch);
    this.logger.info(
      `queued batch ${batch.batchId} (${String(this.queue.state.batches.length)} queued)`
    );
    await this.publishStatus();
  }

  private async handleReplay(message: ReplayRequest): Promise<void> {
    const ordered = [...this.queue.state.batches, ...this.inflight.values()];
    let start = 0;
    if (message.afterBatchId !== null) {
      const found = ordered.findIndex(
        (batch) => batch.batchId === message.afterBatchId
      );
      if (found === -1) {
        this.logger.info(
          `replay anchor ${message.afterBatchId} unknown — resending all`
        );
      } else {
        start = found + 1;
      }
    }
    this.logger.info(`replaying ${String(ordered.length - start)} batch(es)`);
    for (const batch of ordered.slice(start)) {
      if (this.state.socket !== "open") {
        break;
      }
      if (!this.socket.sendFrame(batch)) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- replay must preserve batch order
      const removed = await this.queue.removeBatch(batch.batchId);
      if (removed !== null) {
        this.inflight.set(removed.batchId, removed);
      }
    }
    await this.publishStatus();
  }

  // --- server frames ---------------------------------------------------------

  private async handleSensorBatchAck(message: SensorBatchAck): Promise<void> {
    this.inflight.delete(message.batchId);
    if (message.ok) {
      this.state.lastAckedBatchId = message.batchId;
      await engineStorage.set(STORAGE_KEYS.lastAck, message.batchId);
    } else {
      this.state.lastError = `batch ${message.batchId} rejected (${String(message.suppressedCount)} suppressed)`;
    }
    await this.publishStatus();
  }

  private async markPaired(): Promise<void> {
    const wasPaired = this.state.paired;
    this.state.paired = this.state.clientId !== null;
    this.state.lastError = this.state.paired
      ? null
      : "gateway trusted this browser but no client id was assigned";
    if (this.state.paired) {
      if (!wasPaired) {
        this.logger.info("paired — flushing queue");
      }
      // Flush on every serverHello while paired: batches that queued during a
      // reconnect gap must drain even if the pairing state did not change.
      await this.flushQueue();
    }
    await this.publishStatus();
  }

  private async handleServerHello(message: ServerHello): Promise<void> {
    if (message.deviceName !== null && this.state.deviceName === null) {
      this.state.deviceName = message.deviceName;
      await engineStorage.set(STORAGE_KEYS.deviceName, message.deviceName);
    }
    if (!message.pairingRequired) {
      await this.markPaired();
      return;
    }
    if (this.state.token !== null && !this.pairAttempted) {
      this.sendPairRequest();
      await this.publishStatus();
      return;
    }
    this.state.paired = false;
    this.state.lastError =
      this.state.token === null
        ? "pairing required — paste a token from the desktop app"
        : "waiting for the desktop app to accept pairing";
    await this.publishStatus();
  }

  private async handlePairAccepted(message: PairAccepted): Promise<void> {
    this.state.clientId = message.browserClientId;
    this.state.paired = true;
    this.state.lastError = null;
    this.pairAttempted = false;
    await engineStorage.set(STORAGE_KEYS.clientId, message.browserClientId);
    if (message.deviceName !== null) {
      this.state.deviceName = message.deviceName;
      await engineStorage.set(STORAGE_KEYS.deviceName, message.deviceName);
    }
    this.logger.info(`pair accepted — client ${message.browserClientId}`);
    await this.flushQueue();
    await this.publishStatus();
  }

  private async handlePairRejected(message: PairRejected): Promise<void> {
    this.state.token = null;
    this.state.paired = false;
    this.state.lastError = `pairing rejected: ${message.reason}`;
    await browser.storage.local.remove(STORAGE_KEYS.token);
    this.logger.error(`pair rejected: ${message.reason}`);
    await this.publishStatus();
  }

  private handleFrame(message: WireMessage): void {
    if (message._tag === "actuatorBatch") {
      void this.applyActuatorBatch(message);
      return;
    }
    if (message._tag === "pairAccepted") {
      void this.handlePairAccepted(message);
      return;
    }
    if (message._tag === "pairRejected") {
      void this.handlePairRejected(message);
      return;
    }
    if (message._tag === "ping") {
      this.socket.sendFrame({
        _tag: "pong",
        t: message.t,
        v: PROTOCOL_VERSION,
      });
      return;
    }
    if (message._tag === "pong") {
      this.state.lastPongAt = Date.now();
      return;
    }
    if (message._tag === "replayRequest") {
      void this.handleReplay(message);
      return;
    }
    if (message._tag === "sensorBatchAck") {
      void this.handleSensorBatchAck(message);
      return;
    }
    if (message._tag === "serverHello") {
      void this.handleServerHello(message);
      return;
    }
    this.logger.error(`unexpected ${message._tag} frame from server`);
  }

  private async applyActuatorBatch(batch: ActuatorBatch): Promise<void> {
    await this.actuator.applyBatch(batch);
    await this.publishStatus();
  }

  // --- socket events ---------------------------------------------------------

  private handleSocketOpen(): void {
    this.state.socket = "open";
    this.state.lastPongAt = Date.now();
    this.pairAttempted = false;
    this.logger.info("socket open — sending hello");
    this.socket.sendFrame(this.clientHello());
    void this.publishStatus();
  }

  // --- sensor helpers --------------------------------------------------------

  private async fetchNodeUrl(id: string): Promise<string | null> {
    try {
      const nodes = await browser.bookmarks.get(id);
      const [first] = nodes;
      return first?.url ?? null;
    } catch {
      this.logger.error(`could not resolve url for node ${id}`);
      return null;
    }
  }

  private async recordChanged(
    id: string,
    change: BookmarkChangeLike
  ): Promise<void> {
    const url = change.url ?? (await this.fetchNodeUrl(id));
    this.sensor.changed({ externalId: id, title: change.title, url });
  }

  private registerBookmarkListeners(): void {
    browser.bookmarks.onCreated.addListener((id, node) => {
      this.actuator.invalidate();
      this.sensor.created(toCreatedEvent(id, node));
    });
    browser.bookmarks.onChanged.addListener((id, changeInfo) => {
      this.actuator.invalidate();
      void this.recordChanged(id, changeInfo);
    });
    browser.bookmarks.onMoved.addListener((id, moveInfo) => {
      this.actuator.invalidate();
      this.sensor.moved({
        externalId: id,
        index: moveInfo.index,
        parentExternalId: moveInfo.parentId,
      });
    });
    browser.bookmarks.onRemoved.addListener((id) => {
      this.actuator.invalidate();
      this.sensor.removed({ externalId: id });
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
      if (raw.kind === "bmkPair") {
        const token = raw.token.trim();
        if (token.length === 0) {
          sendResponse(this.replyFor("token must not be empty"));
          return;
        }
        void this.submitPairingToken(token);
        sendResponse(this.replyFor(null));
        return;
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
      await this.queue.load();
      const bag: StoredBag = await browser.storage.local.get([
        STORAGE_KEYS.clientId,
        STORAGE_KEYS.deviceName,
        STORAGE_KEYS.lastAck,
        STORAGE_KEYS.token,
      ]);
      this.state.clientId = readString(bag[STORAGE_KEYS.clientId]);
      this.state.deviceName = readString(bag[STORAGE_KEYS.deviceName]);
      this.state.lastAckedBatchId = readString(bag[STORAGE_KEYS.lastAck]);
      this.state.token = readString(bag[STORAGE_KEYS.token]);
    } catch (error) {
      this.logger.error(`init failed: ${describeError(error)}`);
    }
    this.logger.info(
      `engine up — ${String(this.queue.state.batches.length)} queued batch(es)`
    );
    this.socket.open();
    await this.publishStatus();
  }
}
