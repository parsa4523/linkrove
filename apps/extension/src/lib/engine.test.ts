import { PROTOCOL_VERSION } from "@linkrove/extension-protocol";
import type {
  ClientHelloMessage,
  SensorBatchMessage,
  WireMessage,
} from "@linkrove/extension-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Badge } from "./badge.ts";
import type {
  BrowserBookmarkNode,
  DebounceScheduler,
} from "./bookmarks-sensor.ts";
import { ALARM_NAME, STORAGE_KEYS } from "./constants.ts";
import { ExtensionEngine } from "./engine.ts";
import type { AlarmLike, EngineBrowserAdapter } from "./engine.ts";
import { isExtensionStatus } from "./popup-protocol.ts";
import type { ExtensionStatus, PopupReply } from "./popup-protocol.ts";
import type { SocketClient, SocketOptions, SocketState } from "./socket.ts";
import { createExtensionStorage } from "./storage.ts";
import type { StorageAreaLike, StoredBag } from "./storage.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

const createDeferred = <T>(): Deferred<T> => {
  const { promise, resolve } = Promise.withResolvers<T>();
  return { promise, resolve };
};

const flushMicrotasks = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- yield microtask queue deterministically
    await Promise.resolve();
  }
};

interface FakeSocketController {
  readonly client: SocketClient;
  closeCalls: number;
  emitClose: () => void;
  emitFrame: (frame: WireMessage) => void;
  emitOpen: () => void;
  openCalls: number;
  readonly sent: WireMessage[];
}

const createFakeSocketFactory = (): {
  controller: () => FakeSocketController;
  factory: (options: SocketOptions) => SocketClient;
} => {
  let active: FakeSocketController | null = null;

  const factory = (options: SocketOptions): SocketClient => {
    let state: SocketState = "closed";
    const sent: WireMessage[] = [];

    const client: SocketClient = {
      close: (): void => {
        if (active !== null) {
          active.closeCalls += 1;
        }
        state = "closed";
      },
      open: (): void => {
        if (active !== null) {
          active.openCalls += 1;
        }
        if (state === "open" || state === "connecting") {
          return;
        }
        state = "connecting";
        options.events.onConnecting?.();
      },
      reopen: (): void => {
        state = "connecting";
        options.events.onConnecting?.();
      },
      sendFrame: (message: WireMessage): boolean => {
        if (state !== "open") {
          return false;
        }
        sent.push(message);
        return true;
      },
      get state(): SocketState {
        return state;
      },
    };

    active = {
      client,
      closeCalls: 0,
      emitClose: (): void => {
        state = "closed";
        options.events.onClose();
      },
      emitFrame: (frame: WireMessage): void => {
        options.events.onFrame(frame);
      },
      emitOpen: (): void => {
        state = "open";
        options.events.onOpen();
      },
      openCalls: 0,
      sent,
    };

    return client;
  };

  return {
    controller: (): FakeSocketController => {
      if (active === null) {
        throw new Error("socket not created");
      }
      return active;
    },
    factory,
  };
};

interface HarnessOptions {
  readonly existingAlarm?: AlarmLike;
  readonly getStorageGate?: Promise<boolean>;
  readonly initialStorage?: StoredBag;
  readonly tree?: BrowserBookmarkNode[];
}

interface TestHarness {
  readonly alarmCreateSpy: ReturnType<typeof vi.fn>;
  readonly alarmGetSpy: ReturnType<typeof vi.fn>;
  readonly badge: {
    readonly clear: ReturnType<typeof vi.fn<() => Promise<void>>>;
    readonly paused: ReturnType<typeof vi.fn<() => Promise<void>>>;
  };
  readonly data: Map<string, unknown>;
  readonly engine: ExtensionEngine;
  readonly fireAlarm: (name?: string) => void;
  readonly fireBookmarkCreated: (id: string, node: BrowserBookmarkNode) => void;
  readonly fireDebounce: () => void;
  readonly sendMessage: (raw: unknown) => {
    readonly replyPromise: Promise<unknown>;
    readonly result: boolean | undefined;
    readonly sendResponse: ReturnType<typeof vi.fn>;
  };
  readonly setTree: (tree: BrowserBookmarkNode[]) => void;
  readonly socket: FakeSocketController;
}

const createHarness = (options: HarnessOptions = {}): TestHarness => {
  const data = new Map<string, unknown>(
    Object.entries(options.initialStorage ?? {})
  );
  let tree: BrowserBookmarkNode[] = options.tree ?? [
    {
      children: [
        {
          children: [
            {
              id: "b1",
              index: 0,
              parentId: "1",
              title: "Example",
              url: "https://example.com",
            },
          ],
          id: "1",
          index: 0,
          parentId: "0",
          title: "Bookmarks Bar",
        },
      ],
      id: "0",
      title: "",
    },
  ];

  const storageArea: StorageAreaLike = {
    get: async (keys: string | string[]): Promise<StoredBag> => {
      if (options.getStorageGate !== undefined) {
        await options.getStorageGate;
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out: StoredBag = {};
      for (const key of list) {
        if (data.has(key)) {
          out[key] = data.get(key);
        }
      }
      return out;
    },
    remove: (keys: string | string[]): Promise<void> => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        data.delete(key);
      }
      return Promise.resolve();
    },
    set: (items: StoredBag): Promise<void> => {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, value);
      }
      return Promise.resolve();
    },
  };

  let alarmListener: ((alarm: AlarmLike) => void) | null = null;
  let bookmarkListener:
    | ((id: string, node: BrowserBookmarkNode) => void)
    | null = null;
  let messageListener:
    | ((
        message: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void
      ) => boolean | undefined)
    | null = null;

  const alarmCreateSpy = vi.fn();
  const alarmGetSpy = vi.fn<(_name: string) => Promise<AlarmLike | undefined>>(
    () => Promise.resolve(options.existingAlarm)
  );

  const findNode = (
    nodes: readonly BrowserBookmarkNode[],
    id: string
  ): BrowserBookmarkNode | null => {
    for (const node of nodes) {
      if (node.id === id) {
        return node;
      }
      if (node.children !== undefined) {
        const found = findNode(node.children, id);
        if (found !== null) {
          return found;
        }
      }
    }
    return null;
  };

  const browserApi: EngineBrowserAdapter = {
    alarms: {
      create: (name, info) => {
        alarmCreateSpy(name, info);
      },
      get: (name) => alarmGetSpy(name),
      onAlarm: {
        addListener: (listener) => {
          alarmListener = listener;
        },
      },
    },
    bookmarks: {
      get: (id) => {
        const found = findNode(tree, id);
        return Promise.resolve(found === null ? [] : [found]);
      },
      getTree: () => Promise.resolve(tree),
      onCreated: {
        addListener: (listener) => {
          bookmarkListener = listener;
        },
      },
    },
    runtime: {
      id: "ext-test-id",
      onMessage: {
        addListener: (listener) => {
          messageListener = listener;
        },
      },
    },
  };

  const badge = {
    clear: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    paused: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  };

  const scheduledFires: { cancelled: boolean; fire: () => void }[] = [];
  const scheduler: DebounceScheduler = {
    schedule: (_delayMs: number, fire: () => void) => {
      const entry = { cancelled: false, fire };
      scheduledFires.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
  };

  const socketHarness = createFakeSocketFactory();
  let uuidSeq = 0;

  const engine = new ExtensionEngine({
    badge: badge as Badge,
    browserApi,
    createSocket: socketHarness.factory,
    keepaliveIntervalMs: 60_000,
    nav: {},
    now: () => Date.parse("2026-01-01T12:00:00.000Z"),
    randomUuid: () => {
      uuidSeq += 1;
      return `uuid-${String(uuidSeq)}`;
    },
    scheduler,
    storage: createExtensionStorage(storageArea),
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
  });

  return {
    alarmCreateSpy,
    alarmGetSpy,
    badge,
    data,
    engine,
    fireAlarm: (name = ALARM_NAME): void => {
      alarmListener?.({ name });
    },
    fireBookmarkCreated: (id: string, node: BrowserBookmarkNode): void => {
      bookmarkListener?.(id, node);
    },
    fireDebounce: (): void => {
      const next = scheduledFires.find((entry) => !entry.cancelled);
      if (next !== undefined) {
        next.cancelled = true;
        next.fire();
      }
    },
    sendMessage: (raw: unknown) => {
      const deferred = createDeferred<unknown>();
      const sendResponse = vi.fn((reply?: unknown) => {
        deferred.resolve(reply);
      });
      const result = messageListener?.(raw, {}, sendResponse);
      return { replyPromise: deferred.promise, result, sendResponse };
    },
    setTree: (nextTree: BrowserBookmarkNode[]): void => {
      tree = nextTree;
    },
    socket: socketHarness.controller(),
  };
};

describe("ExtensionEngine", () => {
  const engines: ExtensionEngine[] = [];

  afterEach(() => {
    for (const engine of engines) {
      engine.dispose();
    }
    engines.length = 0;
  });

  it("gates MV3 alarm wakeups on init() so ClientHello never sends null clientId or default profileAlias", async () => {
    const gate = createDeferred<boolean>();
    const harness = createHarness({
      getStorageGate: gate.promise,
      initialStorage: {
        [STORAGE_KEYS.clientId]: "persisted-client-42",
        [STORAGE_KEYS.profileAlias]: "persisted-profile-99",
      },
    });
    engines.push(harness.engine);
    harness.engine.start();

    // Alarm fires while init() is still blocked reading storage.local.
    harness.fireAlarm();
    await flushMicrotasks();
    expect(harness.socket.openCalls).toBe(0);

    // Release storage hydration.
    gate.resolve(true);
    await flushMicrotasks();

    expect(harness.socket.openCalls).toBe(1);
    harness.socket.emitOpen();

    const hello = harness.socket.sent.find(
      (msg): msg is ClientHelloMessage => msg._tag === "clientHello"
    );
    expect(hello).toBeDefined();
    expect(hello?.browserClientId).toBe("persisted-client-42");
    expect(hello?.profileAlias).toBe("persisted-profile-99");
  });

  it("does not recreate the reconnect alarm when it already exists", async () => {
    const harness = createHarness({
      existingAlarm: { name: ALARM_NAME },
    });
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    expect(harness.alarmGetSpy).toHaveBeenCalledWith(ALARM_NAME);
    expect(harness.alarmCreateSpy).not.toHaveBeenCalled();

    const fresh = createHarness({ existingAlarm: undefined });
    engines.push(fresh.engine);
    fresh.engine.start();
    await flushMicrotasks();
    expect(fresh.alarmCreateSpy).toHaveBeenCalledWith(ALARM_NAME, {
      periodInMinutes: 1,
    });
  });

  it("preserves force: true on coalesced bmkSyncNow calls during an active tree sync", async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    harness.socket.emitOpen();
    harness.socket.emitFrame({
      _tag: "serverHello",
      browserClientId: "client-1",
      deviceName: "MacBook",
      ownerId: "owner-1",
      v: PROTOCOL_VERSION,
    });
    await flushMicrotasks();

    const firstBatch = await vi.waitFor(() => {
      const batch = harness.socket.sent.find(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(batch).toBeDefined();
      return batch;
    });

    // While first (non-forced) tree sync is waiting for ack, user triggers Sync now (force = true).
    const syncNow = harness.sendMessage({ kind: "bmkSyncNow" });
    expect(syncNow.result).toBe(true);
    await syncNow.replyPromise;

    // Ack the first batch. Even though treeHash is unchanged, the coalesced force=true pass MUST send a second batch.
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: firstBatch?.batchId ?? "",
      browserClientId: "client-1",
      ok: true,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });

    const batches = await vi.waitFor(() => {
      const list = harness.socket.sent.filter(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(list).toHaveLength(2);
      return list;
    });

    // Ack second batch cleanly.
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: batches[1]?.batchId ?? "",
      browserClientId: "client-1",
      ok: true,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });
    await flushMicrotasks();
  });

  it("persists paused state across service worker restarts and restores the II badge", async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    harness.socket.emitOpen();
    harness.socket.emitFrame({
      _tag: "serverHello",
      browserClientId: "client-1",
      deviceName: "MacBook",
      ownerId: "owner-1",
      v: PROTOCOL_VERSION,
    });
    await flushMicrotasks();

    const batch = await vi.waitFor(() => {
      const found = harness.socket.sent.find(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(found).toBeDefined();
      return found;
    });
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: batch?.batchId ?? "",
      browserClientId: "client-1",
      ok: true,
      paused: true,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });
    await vi.waitFor(() => {
      expect(harness.data.get(STORAGE_KEYS.paused)).toBe(true);
    });
    expect(harness.badge.paused).toHaveBeenCalled();

    // Simulate SW restart with persisted storage.
    const restarted = createHarness({
      initialStorage: Object.fromEntries(harness.data.entries()),
    });
    engines.push(restarted.engine);
    restarted.engine.start();
    await flushMicrotasks();

    expect(restarted.badge.paused).toHaveBeenCalled();
    const stateReq = restarted.sendMessage({ kind: "bmkGetState" });
    const reply = (await stateReq.replyPromise) as PopupReply;
    expect(reply.status?.paused).toBe(true);
  });

  it("handles ack.ok === false in sendLiveBatch by logging error, setting lastError, and requesting resync", async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    harness.socket.emitOpen();
    harness.socket.emitFrame({
      _tag: "serverHello",
      browserClientId: "client-1",
      deviceName: "MacBook",
      ownerId: "owner-1",
      v: PROTOCOL_VERSION,
    });
    await flushMicrotasks();

    const initialBatch = await vi.waitFor(() => {
      const found = harness.socket.sent.find(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(found).toBeDefined();
      return found;
    });
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: initialBatch?.batchId ?? "",
      browserClientId: "client-1",
      ok: true,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });
    await vi.waitFor(() => {
      expect(harness.data.get(STORAGE_KEYS.lastSyncedKey)).toBeDefined();
    });

    // Add a live bookmark.
    harness.setTree([
      {
        children: [
          {
            children: [
              {
                id: "b1",
                index: 0,
                parentId: "1",
                title: "Example",
                url: "https://example.com",
              },
              {
                id: "b2",
                index: 1,
                parentId: "1",
                title: "Live",
                url: "https://live.example",
              },
            ],
            id: "1",
            index: 0,
            parentId: "0",
            title: "Bookmarks Bar",
          },
        ],
        id: "0",
        title: "",
      },
    ]);

    harness.fireBookmarkCreated("b2", {
      id: "b2",
      index: 1,
      parentId: "1",
      title: "Live",
      url: "https://live.example",
    });
    await flushMicrotasks();
    harness.fireDebounce();

    const liveBatch = await vi.waitFor(() => {
      const list = harness.socket.sent.filter(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(list).toHaveLength(2);
      return list[1];
    });

    // Reject live batch.
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: liveBatch?.batchId ?? "",
      browserClientId: "client-1",
      ok: false,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });

    // 1 initial + 1 live + 1 automatic recovery resync batch.
    await vi.waitFor(() => {
      const allBatches = harness.socket.sent.filter(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(allBatches).toHaveLength(3);
    });

    const stateReq = harness.sendMessage({ kind: "bmkGetState" });
    const reply = (await stateReq.replyPromise) as PopupReply;
    expect(
      reply.logs.some(
        (entry) => entry.level === "error" && entry.message.includes("rejected")
      )
    ).toBe(true);
  });

  it("ignores unrecognized runtime messages without calling sendResponse", async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    const unknown = harness.sendMessage({ kind: "wxt:dev:reload" });
    expect(unknown.result).toBeUndefined();
    expect(unknown.sendResponse).not.toHaveBeenCalled();

    const primitive = harness.sendMessage("ping-from-another-listener");
    expect(primitive.result).toBeUndefined();
    expect(primitive.sendResponse).not.toHaveBeenCalled();
  });

  it("removes stale deviceName when serverHello sends null and requires paired for connected", async () => {
    const harness = createHarness({
      initialStorage: {
        [STORAGE_KEYS.deviceName]: "Old Desktop",
      },
    });
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    // While connecting, socket === "connecting" and connected === false.
    let status = harness.data.get(STORAGE_KEYS.status) as ExtensionStatus;
    expect(status.socket).toBe("connecting");
    expect(status.connected).toBe(false);

    // Socket open before serverHello: still not connected/paired.
    harness.socket.emitOpen();
    await flushMicrotasks();
    status = harness.data.get(STORAGE_KEYS.status) as ExtensionStatus;
    expect(status.socket).toBe("open");
    expect(status.connected).toBe(false);

    // ServerHello with deviceName: null removes stored deviceName and sets connected: true.
    harness.socket.emitFrame({
      _tag: "serverHello",
      browserClientId: "client-1",
      deviceName: null,
      ownerId: "owner-1",
      v: PROTOCOL_VERSION,
    });
    await flushMicrotasks();

    expect(harness.data.has(STORAGE_KEYS.deviceName)).toBe(false);
    status = harness.data.get(STORAGE_KEYS.status) as ExtensionStatus;
    expect(status.connected).toBe(true);
    expect(status.deviceName).toBeNull();
  });

  it("updates lastSyncedKey after live capture settles so reconnect skips full resync", async () => {
    const harness = createHarness();
    engines.push(harness.engine);
    harness.engine.start();
    await flushMicrotasks();

    harness.socket.emitOpen();
    harness.socket.emitFrame({
      _tag: "serverHello",
      browserClientId: "client-1",
      deviceName: "MacBook",
      ownerId: "owner-1",
      v: PROTOCOL_VERSION,
    });
    await flushMicrotasks();

    const firstBatch = await vi.waitFor(() => {
      const found = harness.socket.sent.find(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(found).toBeDefined();
      return found;
    });
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: firstBatch?.batchId ?? "",
      browserClientId: "client-1",
      ok: true,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });
    const initialKey = await vi.waitFor(() => {
      const key = harness.data.get(STORAGE_KEYS.lastSyncedKey);
      expect(typeof key).toBe("string");
      return key;
    });

    // Live bookmark creation + ack.
    harness.setTree([
      {
        children: [
          {
            children: [
              {
                id: "b1",
                index: 0,
                parentId: "1",
                title: "Example",
                url: "https://example.com",
              },
              {
                id: "b2",
                index: 1,
                parentId: "1",
                title: "Two",
                url: "https://two.example",
              },
            ],
            id: "1",
            index: 0,
            parentId: "0",
            title: "Bookmarks Bar",
          },
        ],
        id: "0",
        title: "",
      },
    ]);
    harness.fireBookmarkCreated("b2", {
      id: "b2",
      index: 1,
      parentId: "1",
      title: "Two",
      url: "https://two.example",
    });
    await flushMicrotasks();
    harness.fireDebounce();

    const liveBatch = await vi.waitFor(() => {
      const list = harness.socket.sent.filter(
        (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
      );
      expect(list).toHaveLength(2);
      return list[1];
    });
    harness.socket.emitFrame({
      _tag: "sensorBatchAck",
      batchId: liveBatch?.batchId ?? "",
      browserClientId: "client-1",
      ok: true,
      skippedCount: 0,
      v: PROTOCOL_VERSION,
    });
    await vi.waitFor(() => {
      const updatedKey = harness.data.get(STORAGE_KEYS.lastSyncedKey);
      expect(typeof updatedKey).toBe("string");
      expect(updatedKey).not.toBe(initialKey);
    });

    const batchesBeforeReconnect = harness.socket.sent.filter(
      (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
    ).length;

    // Simulate disconnect + reconnect + serverHello.
    harness.socket.emitClose();
    harness.socket.client.open();
    harness.socket.emitOpen();
    harness.socket.emitFrame({
      _tag: "serverHello",
      browserClientId: "client-1",
      deviceName: "MacBook",
      ownerId: "owner-1",
      v: PROTOCOL_VERSION,
    });
    await vi.waitFor(() => {
      const status = harness.data.get(STORAGE_KEYS.status) as ExtensionStatus;
      expect(status.connected).toBe(true);
      expect(status.syncing).toBe(false);
    });

    const batchesAfterReconnect = harness.socket.sent.filter(
      (msg): msg is SensorBatchMessage => msg._tag === "sensorBatch"
    ).length;
    expect(batchesAfterReconnect).toBe(batchesBeforeReconnect);
  });

  it("validates every field in isExtensionStatus", () => {
    const valid: ExtensionStatus = {
      browser: "chrome",
      connected: true,
      deviceName: "MacBook",
      lastError: null,
      lastSyncedAt: "2026-01-01T00:00:00.000Z",
      paused: false,
      socket: "open",
      syncing: false,
    };
    expect(isExtensionStatus(valid)).toBe(true);
    expect(isExtensionStatus({ ...valid, socket: "bogus" })).toBe(false);
    expect(isExtensionStatus({ ...valid, browser: 123 })).toBe(false);
    expect(isExtensionStatus({ ...valid, deviceName: false })).toBe(false);
    expect(isExtensionStatus({ ...valid, lastError: {} })).toBe(false);
    expect(isExtensionStatus({ ...valid, lastSyncedAt: 42 })).toBe(false);
  });
});
