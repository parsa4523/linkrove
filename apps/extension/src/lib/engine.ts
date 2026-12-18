import { PROTOCOL_VERSION } from "@linkrove/extension-protocol";
import type {
  Browser,
  ClientHelloMessage,
  SensorBatchAckMessage,
  SensorBatchMessage,
  ServerHelloMessage,
  WireMessage,
} from "@linkrove/extension-protocol";
import { browser } from "wxt/browser";

import { createBadge, findBadgeApi } from "./badge.ts";
import type { Badge } from "./badge.ts";
import {
  chunkOps,
  computeTreeHash,
  createSensorCore,
  flattenBookmarkTree,
  resolveAncestorOps,
} from "./bookmarks-sensor.ts";
import type {
  BrowserBookmarkNode,
  DebounceScheduler,
  SensorCore,
} from "./bookmarks-sensor.ts";
import { detectBrowser } from "./browser-detect.ts";
import type { BrowserNavigatorLike } from "./browser-detect.ts";
import {
  ACK_TIMEOUT_MS,
  ALARM_NAME,
  ALARM_PERIOD_MINUTES,
  DEBOUNCE_MAX_WAIT_MS,
  DEBOUNCE_MS,
  KEEPALIVE_INTERVAL_MS,
  LOG_CAPACITY,
  PING_STALE_MS,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  SNAPSHOT_CHUNK_SIZE,
  WS_URL,
} from "./constants.ts";
import { createRingLogger } from "./logger.ts";
import type { LogEntry, RingLogger } from "./logger.ts";
import { isPopupMessage } from "./popup-protocol.ts";
import type {
  ExtensionStatus,
  PopupMessage,
  PopupReply,
} from "./popup-protocol.ts";
import { ReconnectingSocket } from "./socket.ts";
import type { SocketClient, SocketOptions, SocketState } from "./socket.ts";
import { createExtensionStorage } from "./storage.ts";
import type { ExtensionStorage } from "./storage.ts";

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
  socket: SocketState;
  syncing: boolean;
}

interface PendingAck {
  readonly reject: (reason: Error) => void;
  readonly resolve: (ack: SensorBatchAckMessage) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface AlarmLike {
  readonly name: string;
}

export interface EngineBrowserAdapter {
  readonly alarms: {
    readonly create: (
      name: string,
      info: { readonly periodInMinutes: number }
    ) => Promise<void> | void;
    readonly get: (name: string) => Promise<AlarmLike | undefined>;
    readonly onAlarm: {
      readonly addListener: (listener: (alarm: AlarmLike) => void) => void;
    };
  };
  readonly bookmarks: {
    readonly get: (id: string) => Promise<readonly BrowserBookmarkNode[]>;
    readonly getTree: () => Promise<readonly BrowserBookmarkNode[]>;
    readonly onCreated: {
      readonly addListener: (
        listener: (id: string, node: BrowserBookmarkNode) => void
      ) => void;
    };
  };
  readonly runtime: {
    readonly id: string;
    readonly onMessage: {
      readonly addListener: (
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response?: unknown) => void
        ) => boolean | undefined
      ) => void;
    };
  };
}

export interface EngineDeps {
  readonly ackTimeoutMs?: number;
  readonly badge?: Badge;
  readonly browserApi?: EngineBrowserAdapter;
  readonly createSocket?: (options: SocketOptions) => SocketClient;
  readonly debounceMaxWaitMs?: number;
  readonly debounceMs?: number;
  readonly keepaliveIntervalMs?: number;
  readonly nav?: BrowserNavigatorLike;
  readonly now?: () => number;
  readonly pingStaleMs?: number;
  readonly randomUuid?: () => string;
  readonly scheduler?: DebounceScheduler;
  readonly storage?: ExtensionStorage;
  readonly userAgent?: string;
}

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const syncKeyOf = (ownerId: string | null, treeHash: string): string =>
  `${ownerId ?? "local"}:${treeHash}`;

const defaultBrowserAdapter = (): EngineBrowserAdapter => ({
  alarms: {
    create: (name, info) => browser.alarms.create(name, info),
    get: (name) => browser.alarms.get(name),
    onAlarm: {
      addListener: (listener) => {
        browser.alarms.onAlarm.addListener(listener);
      },
    },
  },
  bookmarks: {
    get: (id) => browser.bookmarks.get(id),
    getTree: () => browser.bookmarks.getTree(),
    onCreated: {
      addListener: (listener) => {
        browser.bookmarks.onCreated.addListener(listener);
      },
    },
  },
  runtime: {
    get id(): string {
      return browser.runtime.id;
    },
    onMessage: {
      addListener: (listener) => {
        browser.runtime.onMessage.addListener((raw, sender, sendResponse) =>
          listener(raw, sender, sendResponse)
        );
      },
    },
  },
});

const defaultDebounceScheduler = (): DebounceScheduler => ({
  schedule: (delayMs: number, fire: () => void) => {
    const handle = setTimeout(fire, delayMs);
    return () => {
      clearTimeout(handle);
    };
  },
});

const defaultUserAgent = (): string =>
  typeof navigator === "object" && navigator !== null
    ? navigator.userAgent
    : "";

/**
 * Extension engine: connects to the desktop gateway on localhost, auto-pairs
 * per profile, catches up via chunked `getTree()` on connect/owner change,
 * captures live `onCreated` bookmarks while online, and keepsalive + alarm.
 */
export class ExtensionEngine {
  private readonly ackTimeoutMs: number;
  private readonly badge: Badge;
  private readonly browserApi: EngineBrowserAdapter;
  private disposed = false;
  private keepaliveHandle: ReturnType<typeof setInterval> | null = null;
  private readonly keepaliveIntervalMs: number;
  private liveEventSeq = 0;
  private liveQueue: Promise<void> = Promise.resolve();
  private readonly logger: RingLogger;
  private readonly nav: BrowserNavigatorLike | undefined;
  private readonly now: () => number;
  private readonly pendingAcks = new Map<string, PendingAck>();
  private readonly pingStaleMs: number;
  private readonly randomUuid: () => string;
  private ready: Promise<void> = Promise.resolve();
  private resyncForce = false;
  private resyncRequested = false;
  private readonly sensor: SensorCore;
  private readonly socket: SocketClient;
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
  private readonly storage: ExtensionStorage;
  private syncPromise: Promise<void> | null = null;
  private readonly userAgent: string;

  constructor(deps: EngineDeps = {}) {
    this.ackTimeoutMs = deps.ackTimeoutMs ?? ACK_TIMEOUT_MS;
    this.badge = deps.badge ?? createBadge(findBadgeApi());
    this.browserApi = deps.browserApi ?? defaultBrowserAdapter();
    this.keepaliveIntervalMs =
      deps.keepaliveIntervalMs ?? KEEPALIVE_INTERVAL_MS;
    this.nav = deps.nav;
    this.now = deps.now ?? ((): number => Date.now());
    this.pingStaleMs = deps.pingStaleMs ?? PING_STALE_MS;
    this.randomUuid = deps.randomUuid ?? ((): string => crypto.randomUUID());
    this.storage = deps.storage ?? createExtensionStorage();
    this.userAgent = deps.userAgent ?? defaultUserAgent();

    this.logger = createRingLogger(LOG_CAPACITY, (): string => this.nowIso());

    const createSocket =
      deps.createSocket ??
      ((options: SocketOptions): SocketClient =>
        new ReconnectingSocket(options));

    this.socket = createSocket({
      events: {
        onClose: (): void => {
          this.state.socket = "closed";
          this.state.paired = false;
          this.rejectAllPendingAcks("socket closed");
          void this.publishStatus();
        },
        onConnecting: (): void => {
          this.state.socket = "connecting";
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
      chunkSize: SNAPSHOT_CHUNK_SIZE,
      debounceMs: deps.debounceMs ?? DEBOUNCE_MS,
      maxWaitMs: deps.debounceMaxWaitMs ?? DEBOUNCE_MAX_WAIT_MS,
      newBatchId: (): string => this.randomUuid(),
      onBatch: (batch: SensorBatchMessage): void => {
        this.enqueueLiveBatch(batch);
      },
      scheduler: deps.scheduler ?? defaultDebounceScheduler(),
    });
  }

  /** Registers every event listener synchronously and starts initialization. */
  start(): void {
    this.registerPopupBridge();
    this.registerAlarmWatchdog();
    this.registerBookmarkListeners();
    this.startKeepalive();
    this.ready = this.init();
  }

  /** Stops keepalive timers, clears pending buffers/acks, and closes socket. */
  dispose(): void {
    this.disposed = true;
    if (this.keepaliveHandle !== null) {
      clearInterval(this.keepaliveHandle);
      this.keepaliveHandle = null;
    }
    this.sensor.clear();
    this.rejectAllPendingAcks("engine disposed");
    this.socket.close();
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  // --- status snapshot + badge ---------------------------------------------

  private snapshot(): ExtensionStatus {
    return {
      browser: this.state.browserName,
      connected: this.state.socket === "open" && this.state.paired,
      deviceName: this.state.deviceName,
      lastError: this.state.lastError,
      lastSyncedAt: this.state.lastSyncedAt,
      paused: this.state.paused,
      socket: this.state.socket,
      syncing: this.state.syncing,
    };
  }

  private async publishStatus(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const status = this.snapshot();
    await (status.paused ? this.badge.paused() : this.badge.clear());
    await this.storage.saveStatus(status);
  }

  // --- handshake + tree catch-up -------------------------------------------

  private clientHello(): ClientHelloMessage {
    return {
      _tag: "clientHello",
      browser:
        this.state.browserName ?? detectBrowser(this.userAgent, this.nav),
      browserClientId: this.state.clientId,
      extensionId: this.browserApi.runtime.id,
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
    }, this.ackTimeoutMs);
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
    await this.storage.clearSyncKey();
  }

  private triggerTreeSync(force = false): Promise<void> {
    if (this.syncPromise !== null) {
      this.resyncRequested = true;
      this.resyncForce ||= force;
      return this.syncPromise;
    }
    const run = async (): Promise<void> => {
      let nextForce = force;
      try {
        do {
          this.resyncRequested = false;
          this.resyncForce = false;
          // oxlint-disable-next-line no-await-in-loop -- serial tree catch-up passes
          await this.performTreeSync(nextForce);
          nextForce = this.resyncForce;
        } while (
          !this.disposed &&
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
    const { browserName, clientId, ownerId } = this.state;
    if (
      this.disposed ||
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
      const roots = await this.browserApi.bookmarks.getTree();
      const happenedAt = this.nowIso();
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
          batchId: this.randomUuid(),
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
        await this.storage.savePaused(true);
        this.logger.info("sync paused in desktop app");
      } else {
        this.state.lastSyncedKey = nextKey;
        this.state.lastSyncedAt = this.nowIso();
        await this.storage.saveSyncResult(
          this.state.lastSyncedAt,
          nextKey,
          false
        );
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

  private splitLiveBatch(batch: SensorBatchMessage): SensorBatchMessage[] {
    if (batch.ops.length <= SNAPSHOT_CHUNK_SIZE) {
      return [batch];
    }
    const chunks = chunkOps(batch.ops, SNAPSHOT_CHUNK_SIZE);
    return chunks.map((chunk, index) => ({
      ...batch,
      batchId: index === 0 ? batch.batchId : this.randomUuid(),
      ops: chunk,
    }));
  }

  private enqueueLiveBatch(batch: SensorBatchMessage): void {
    const previous = this.liveQueue;
    const run = async (): Promise<void> => {
      try {
        await previous;
      } catch {
        // Keep queue alive if an earlier task rejected.
      }
      await this.sendLiveBatch(batch);
    };
    this.liveQueue = run();
  }

  private async sendLiveBatch(batch: SensorBatchMessage): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.syncPromise !== null) {
      // Tree sync is already in flight; flag a follow-up check instead of
      // racing an incremental batch ahead of parent chunks.
      this.resyncRequested = true;
      return;
    }

    const seqBeforeSend = this.liveEventSeq;
    const subBatches = this.splitLiveBatch(batch);

    try {
      let capturedCount = 0;
      let rejectedBatchId: string | null = null;
      let paused = false;

      for (const subBatch of subBatches) {
        // oxlint-disable-next-line no-await-in-loop -- preserve chunk order for large live bursts
        const ack = await this.sendBatchAwaitAck(subBatch);
        if (!ack.ok) {
          rejectedBatchId = subBatch.batchId;
          break;
        }
        if (ack.paused === true) {
          paused = true;
          break;
        }
        capturedCount += subBatch.ops.length;
      }

      if (rejectedBatchId !== null) {
        const msg = `live batch ${rejectedBatchId} rejected by app`;
        this.state.lastError = msg;
        this.logger.error(msg);
        await this.clearSyncKey();
        void this.triggerTreeSync();
        return;
      }

      if (paused) {
        this.state.paused = true;
        await this.storage.savePaused(true);
        this.logger.info("sync paused in desktop app");
        return;
      }

      this.state.paused = false;
      this.state.lastError = null;
      this.state.lastSyncedAt = this.nowIso();

      let nextKey: string | null = null;
      if (this.liveEventSeq === seqBeforeSend) {
        const roots = await this.browserApi.bookmarks.getTree();
        const treeOps = flattenBookmarkTree(roots, this.state.lastSyncedAt);
        const treeHash = await computeTreeHash(treeOps);
        if (this.liveEventSeq === seqBeforeSend) {
          nextKey = syncKeyOf(this.state.ownerId, treeHash);
          this.state.lastSyncedKey = nextKey;
        }
      }

      await this.storage.saveSyncResult(
        this.state.lastSyncedAt,
        nextKey,
        false
      );
      this.logger.info(`captured ${String(capturedCount)} item(s)`);
    } catch (error) {
      const msg = describeError(error);
      this.state.lastError = msg;
      this.logger.error(`live capture failed: ${msg}`);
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
    if (this.disposed) {
      return;
    }
    this.state.clientId = message.browserClientId;
    this.state.deviceName = message.deviceName;
    this.state.ownerId = message.ownerId;
    this.state.paired = true;
    this.state.lastError = null;
    await this.storage.saveHandshake(
      message.browserClientId,
      message.deviceName
    );
    await this.publishStatus();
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
        this.state.lastPongAt = this.now();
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
    this.state.lastPongAt = this.now();
    this.logger.info("socket open — sending hello");
    this.socket.sendFrame(this.clientHello());
    void this.publishStatus();
  }

  private async handleBookmarkCreated(
    id: string,
    node: BrowserBookmarkNode
  ): Promise<void> {
    await this.ready;
    if (this.disposed || node.url === undefined) {
      return;
    }
    this.liveEventSeq += 1;
    if (this.state.socket !== "open" || !this.state.paired) {
      return;
    }
    if (this.syncPromise !== null) {
      this.resyncRequested = true;
      return;
    }
    const happenedAt = this.nowIso();
    const resolved = await resolveAncestorOps(
      node.parentId,
      happenedAt,
      (cursor) => this.browserApi.bookmarks.get(cursor)
    );
    this.sensor.pushCreated([
      ...resolved.ancestors,
      {
        _tag: "created",
        externalId: id,
        happenedAt,
        index: node.index ?? 0,
        parentExternalId: resolved.parentExternalId,
        title: node.title ?? "",
        url: node.url,
      },
    ]);
  }

  private registerBookmarkListeners(): void {
    this.browserApi.bookmarks.onCreated.addListener((id, node) => {
      void this.handleBookmarkCreated(id, node);
    });
  }

  // --- popup bridge ----------------------------------------------------------

  private replyFor(error: string | null): PopupReply {
    const logs: LogEntry[] = this.logger.entries();
    return { error, logs, ok: error === null, status: this.snapshot() };
  }

  private async handlePopupMessage(
    message: PopupMessage,
    sendResponse: (response?: unknown) => void
  ): Promise<void> {
    await this.ready;
    if (message.kind === "bmkSyncNow") {
      void this.triggerTreeSync(true);
    }
    sendResponse(this.replyFor(null));
  }

  private registerPopupBridge(): void {
    this.browserApi.runtime.onMessage.addListener(
      (raw, _sender, sendResponse) => {
        if (!isPopupMessage(raw)) {
          return;
        }
        void this.handlePopupMessage(raw, sendResponse);
        return true;
      }
    );
  }

  // --- keepalive + alarm watchdog -------------------------------------------

  private startKeepalive(): void {
    this.keepaliveHandle = setInterval(() => {
      if (this.disposed || this.socket.state !== "open") {
        return;
      }
      const now = this.now();
      const lastPong = this.state.lastPongAt;
      if (lastPong !== null && now - lastPong > this.pingStaleMs) {
        this.state.lastError = "keepalive timeout";
        this.logger.error("keepalive timeout — reopening socket");
        this.socket.reopen();
        return;
      }
      this.socket.sendFrame({ _tag: "ping", t: now, v: PROTOCOL_VERSION });
    }, this.keepaliveIntervalMs);
  }

  private async handleAlarm(): Promise<void> {
    await this.ready;
    if (this.disposed) {
      return;
    }
    if (this.socket.state === "open" || this.socket.state === "connecting") {
      return;
    }
    this.logger.info("alarm watchdog reconnecting");
    this.socket.open();
  }

  private registerAlarmWatchdog(): void {
    this.browserApi.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name !== ALARM_NAME) {
        return;
      }
      void this.handleAlarm();
    });
  }

  // --- init ------------------------------------------------------------------

  private async ensureAlarm(): Promise<void> {
    const existing = await this.browserApi.alarms.get(ALARM_NAME);
    if (existing === undefined) {
      await this.browserApi.alarms.create(ALARM_NAME, {
        periodInMinutes: ALARM_PERIOD_MINUTES,
      });
    }
  }

  private async init(): Promise<void> {
    this.state.browserName = detectBrowser(this.userAgent, this.nav);
    try {
      const persisted = await this.storage.loadEngineState();
      this.state.clientId = persisted.clientId;
      this.state.deviceName = persisted.deviceName;
      this.state.lastSyncedAt = persisted.lastSyncedAt;
      this.state.lastSyncedKey = persisted.lastSyncedKey;
      this.state.paused = persisted.paused;
      let { profileAlias } = persisted;
      if (profileAlias === null || profileAlias === "") {
        profileAlias = this.randomUuid();
        await this.storage.saveProfileAlias(profileAlias);
      }
      this.state.profileAlias = profileAlias;
      await this.ensureAlarm();
    } catch (error) {
      this.logger.error(`init failed: ${describeError(error)}`);
    }
    if (this.disposed) {
      return;
    }
    this.logger.info("engine up");
    await this.publishStatus();
    this.socket.open();
  }
}
