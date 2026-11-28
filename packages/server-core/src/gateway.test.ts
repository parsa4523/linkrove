// Gateway core tests: pairing/token validation, replay buffer windowing,
// registry bookkeeping, actuator fan-out and ack routing — with fake sockets.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { PROTOCOL_VERSION, parseFrame } from "@bookmark/extension-protocol";
import type { WireMessage, ClientHello } from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import {
  REPLAY_BUFFER_LIMIT,
  ReplayBuffer,
  isKnownClient,
  makeGatewayCore,
  pairingKey,
  pairingRequired,
  readPairedClients,
  stableClientId,
  writePairedClients,
} from "./extension-gateway.ts";
import type {
  GatewayBridge,
  GatewaySocketEvent,
  GatewaySocketLike,
  GatewayStatus,
  PairedClientsFile,
} from "./extension-gateway.ts";

const TOKEN = "a".repeat(64);

interface FakeSocket extends GatewaySocketLike {
  closed: boolean;
  readonly emitClose: () => void;
  readonly emitMessage: (data: unknown) => void;
  readonly frames: WireMessage[];
}

const makeFakeSocket = (): FakeSocket => {
  const frames: WireMessage[] = [];
  const messageListeners: ((data: unknown) => void)[] = [];
  const closeListeners: ((data: unknown) => void)[] = [];
  const socket: FakeSocket = {
    close: () => {
      socket.closed = true;
    },
    closed: false,
    emitClose: () => {
      socket.closed = true;
      for (const listener of closeListeners) {
        listener(null);
      }
    },
    emitMessage: (data) => {
      for (const listener of messageListeners) {
        listener(data);
      }
    },
    frames,
    off: (event: GatewaySocketEvent, listener: (data: unknown) => void) => {
      const pool = event === "message" ? messageListeners : closeListeners;
      const index = pool.indexOf(listener);
      if (index !== -1) {
        pool.splice(index, 1);
      }
    },
    on: (event: GatewaySocketEvent, listener: (data: unknown) => void) => {
      if (event === "message") {
        messageListeners.push(listener);
        return;
      }
      closeListeners.push(listener);
    },
    send: (data: string) => {
      const frame = parseFrame(data);
      if (frame.ok) {
        frames.push(frame.value);
      }
    },
  };
  return socket;
};

interface Store {
  file: PairedClientsFile;
}

const makeStore = (): Store => ({ file: { clients: {} } });

const makeCore = (store: Store = makeStore()) => {
  const traces: string[] = [];
  const core = makeGatewayCore({
    deviceName: () => "test-device",
    loadPairedClients: () => ({ clients: { ...store.file.clients } }),
    persistPairedClients: (file) => {
      store.file = { clients: { ...file.clients } };
    },
    token: () => TOKEN,
    trace: (message) => {
      traces.push(message);
    },
  });
  return { core, traces };
};

const lastFrame = (socket: FakeSocket): WireMessage | undefined =>
  socket.frames.at(-1);

const helloFrame = (
  overrides: Partial<typeof ClientHello.Type> = {}
): WireMessage => ({
  _tag: "clientHello",
  browser: "chrome",
  browserClientId: null,
  extensionId: "ext-1",
  lastAckedBatchId: null,
  pairingToken: null,
  profileAlias: "Default",
  protocolVersion: PROTOCOL_VERSION,
  v: PROTOCOL_VERSION,
  ...overrides,
});

const sensorBatchFrame = (
  browserClientId: string,
  batchId: string
): WireMessage => ({
  _tag: "sensorBatch",
  batchId,
  browserClientId,
  ops: [
    {
      _tag: "created",
      externalId: `ext-${batchId}`,
      happenedAt: "2026-01-01T00:00:00.000Z",
      index: 0,
      parentExternalId: null,
      title: "Example",
      url: "https://example.com",
    },
  ],
  v: PROTOCOL_VERSION,
});

/** Pair a fake socket via hello-token and return the assigned client id. */
const pairSocket = (
  core: ReturnType<typeof makeGatewayCore>,
  store: Store,
  profileAlias = "Default"
): { browserClientId: string; socket: FakeSocket } => {
  const socket = makeFakeSocket();
  core.acceptSocket(socket);
  socket.emitMessage(
    JSON.stringify(helloFrame({ pairingToken: TOKEN, profileAlias }))
  );
  const browserClientId =
    store.file.clients[pairingKey("chrome", profileAlias)];
  if (browserClientId === undefined) {
    throw new Error("socket did not pair");
  }
  return { browserClientId, socket };
};

describe("pairingRequired", () => {
  it("only requires pairing when neither token nor known client matched", () => {
    expect(pairingRequired({ knownClientId: false, tokenValid: true })).toBe(
      false
    );
    expect(pairingRequired({ knownClientId: true, tokenValid: false })).toBe(
      false
    );
    expect(pairingRequired({ knownClientId: false, tokenValid: false })).toBe(
      true
    );
  });
});

describe("paired client ids", () => {
  it("are stable per browser+profile and persisted", () => {
    const file: PairedClientsFile = { clients: {} };
    const first = stableClientId(file, "chrome", "Default");
    const second = stableClientId(file, "chrome", "Default");
    expect(first).toBe(second);
    const otherProfile = stableClientId(file, "chrome", "Personal");
    expect(otherProfile).not.toBe(first);
    expect(isKnownClient(file, "chrome", "Default", first)).toBe(true);
    expect(isKnownClient(file, "chrome", "Default", "nope")).toBe(false);
    expect(isKnownClient(file, "chrome", "Default", null)).toBe(false);
  });

  it("survive a write/read round trip", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bookmark-gateway-"));
    try {
      const filePath = path.join(dir, "paired-clients.json");
      const file: PairedClientsFile = { clients: {} };
      const id = stableClientId(file, "arc", "Default");
      writePairedClients(filePath, file);
      expect(
        readPairedClients(filePath).clients[pairingKey("arc", "Default")]
      ).toBe(id);
      expect(readPairedClients(path.join(dir, "missing.json")).clients).toEqual(
        {}
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

const batch = (batchId: string): Parameters<ReplayBuffer["push"]>[0] =>
  sensorBatchFrame("client-1", batchId) as Parameters<ReplayBuffer["push"]>[0];

describe("ReplayBuffer", () => {
  it("keeps only the last REPLAY_BUFFER_LIMIT batches", () => {
    const buffer = new ReplayBuffer();
    const total = REPLAY_BUFFER_LIMIT + 10;
    for (let index = 0; index < total; index += 1) {
      buffer.push(batch(`b${String(index)}`));
    }
    expect(buffer.size()).toBe(REPLAY_BUFFER_LIMIT);
    expect(buffer.contains("b0")).toBe(false);
    expect(buffer.contains(`b${String(total - 1)}`)).toBe(true);
  });

  it("replays everything after the acked batch id", () => {
    const buffer = new ReplayBuffer();
    buffer.push(batch("b1"), batch("b2"), batch("b3"));
    expect(buffer.since("b1").map((entry) => entry.batchId)).toEqual([
      "b2",
      "b3",
    ]);
    expect(buffer.since(null)).toHaveLength(3);
    expect(buffer.since("unknown")).toHaveLength(3);
    expect(buffer.since("b3")).toEqual([]);
  });
});

describe("makeGatewayCore", () => {
  it("pairs immediately when clientHello carries the valid token", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const socket = makeFakeSocket();
    core.acceptSocket(socket);
    socket.emitMessage(JSON.stringify(helloFrame({ pairingToken: TOKEN })));
    const hello = lastFrame(socket);
    expect(hello?._tag).toBe("serverHello");
    if (hello?._tag === "serverHello") {
      expect(hello.pairingRequired).toBe(false);
      expect(hello.deviceName).toBe("test-device");
    }
    expect(core.connectedCount()).toBe(1);
    expect(Object.keys(store.file.clients)).toHaveLength(1);
  });

  it("walks the pairRequest flow and stores a stable client id", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const socket = makeFakeSocket();
    core.acceptSocket(socket);
    socket.emitMessage(JSON.stringify(helloFrame()));
    socket.emitMessage(
      JSON.stringify({
        _tag: "pairRequest",
        deviceName: "Work laptop",
        pairingToken: "b".repeat(64),
        v: PROTOCOL_VERSION,
      })
    );
    socket.emitMessage(
      JSON.stringify({
        _tag: "pairRequest",
        deviceName: "Work laptop",
        pairingToken: TOKEN,
        v: PROTOCOL_VERSION,
      })
    );
    const rejected = socket.frames.at(-2);
    const accepted = lastFrame(socket);
    expect(rejected?._tag).toBe("pairRejected");
    expect(accepted?._tag).toBe("pairAccepted");
    if (accepted?._tag === "pairAccepted") {
      expect(accepted.browserClientId).toBe(
        store.file.clients[pairingKey("chrome", "Default")]
      );
    }
  });

  it("re-pairs a returning client from its stored browserClientId", () => {
    const store = makeStore();
    const first = pairSocket(makeCore(store).core, store);
    const secondCore = makeCore(store).core;
    const second = makeFakeSocket();
    secondCore.acceptSocket(second);
    second.emitMessage(
      JSON.stringify(helloFrame({ browserClientId: first.browserClientId }))
    );
    const hello = lastFrame(second);
    expect(hello?._tag).toBe("serverHello");
    if (hello?._tag === "serverHello") {
      expect(hello.pairingRequired).toBe(false);
    }
  });

  it("stores sensor batches for replay, forwards them, and routes acks by batchId", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const { browserClientId, socket } = pairSocket(core, store);

    const batches: WireMessage[] = [];
    core.setBridge({
      onSensorBatch: (frame) => {
        batches.push(frame);
      },
    } satisfies GatewayBridge);
    socket.emitMessage(
      JSON.stringify(sensorBatchFrame(browserClientId, "batch-1"))
    );
    expect(batches).toHaveLength(1);
    socket.emitMessage(
      JSON.stringify(sensorBatchFrame("other-client", "batch-2"))
    );
    expect(batches).toHaveLength(1);

    core.sendSensorBatchAck({
      _tag: "sensorBatchAck",
      batchId: "batch-1",
      ok: true,
      suppressedCount: 0,
      v: PROTOCOL_VERSION,
    });
    expect(lastFrame(socket)?._tag).toBe("sensorBatchAck");

    socket.emitMessage(
      JSON.stringify({
        _tag: "replayRequest",
        afterBatchId: null,
        v: PROTOCOL_VERSION,
      })
    );
    const replayed = socket.frames.filter(
      (frame) => frame._tag === "sensorBatch"
    );
    expect(replayed).toHaveLength(1);
    expect(
      replayed.map((frame) =>
        frame._tag === "sensorBatch" ? frame.batchId : ""
      )
    ).toEqual(["batch-1"]);
  });

  it("replays only batches after the last acked batch id", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const { browserClientId, socket } = pairSocket(core, store);
    for (const batchId of ["b1", "b2", "b3"]) {
      socket.emitMessage(
        JSON.stringify(sensorBatchFrame(browserClientId, batchId))
      );
    }
    socket.emitMessage(
      JSON.stringify({
        _tag: "replayRequest",
        afterBatchId: "b2",
        v: PROTOCOL_VERSION,
      })
    );
    const replayed = socket.frames.filter(
      (frame) => frame._tag === "sensorBatch"
    );
    expect(
      replayed.map((frame) =>
        frame._tag === "sensorBatch" ? frame.batchId : ""
      )
    ).toEqual(["b3"]);
  });

  it("fans actuator batches out to every client except the origin", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const origin = pairSocket(core, store, "A");
    const peer = pairSocket(core, store, "B");
    expect(peer.browserClientId).not.toBe(origin.browserClientId);
    core.sendActuatorBatch({
      _tag: "actuatorBatch",
      batchId: "act-1",
      ops: [],
      originClientId: origin.browserClientId,
      v: PROTOCOL_VERSION,
    });
    expect(
      origin.socket.frames.some((frame) => frame._tag === "actuatorBatch")
    ).toBe(false);
    expect(
      peer.socket.frames.some((frame) => frame._tag === "actuatorBatch")
    ).toBe(true);
  });

  it("parks actuator batches while disconnected and drains them on register", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    // No client connected: the batch parks instead of vanishing.
    core.sendActuatorBatch({
      _tag: "actuatorBatch",
      batchId: "parked-1",
      ops: [],
      originClientId: "gone-client",
      v: PROTOCOL_VERSION,
    });
    // A client pairs: the parked batch drains to it (originClientId differs,
    // so the new client receives it).
    const fresh = pairSocket(core, store, "A");
    expect(
      fresh.socket.frames.some(
        (frame) =>
          frame._tag === "actuatorBatch" && frame.batchId === "parked-1"
      )
    ).toBe(true);
    // The queue is drained, not re-sent on the next register.
    const second = pairSocket(core, store, "B");
    expect(
      second.socket.frames.some((frame) => frame._tag === "actuatorBatch")
    ).toBe(false);
  });

  it("closes the evicted socket when a client id re-registers", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const first = pairSocket(core, store, "A");
    const second = pairSocket(core, store, "A");
    expect(second.browserClientId).toBe(first.browserClientId);
    expect(first.socket.closed).toBe(true);
  });

  it("answers pings and forwards opAcks from paired clients", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const socket = makeFakeSocket();
    core.acceptSocket(socket);
    socket.emitMessage(
      JSON.stringify({ _tag: "ping", t: 42, v: PROTOCOL_VERSION })
    );
    expect(lastFrame(socket)).toEqual({
      _tag: "pong",
      t: 42,
      v: PROTOCOL_VERSION,
    });

    const opAcks: WireMessage[] = [];
    core.setBridge({
      onOpAck: (ack) => {
        opAcks.push(ack);
      },
    } satisfies GatewayBridge);
    socket.emitMessage(JSON.stringify(helloFrame({ pairingToken: TOKEN })));
    socket.emitMessage(
      JSON.stringify({
        _tag: "opAck",
        batchId: "act-1",
        code: null,
        externalId: null,
        message: null,
        ok: true,
        opId: "op-1",
        v: PROTOCOL_VERSION,
      })
    );
    expect(opAcks).toHaveLength(1);
  });

  it("reports connection count changes to the bridge", () => {
    const store = makeStore();
    const { core } = makeCore(store);
    const statuses: GatewayStatus[] = [];
    core.setBridge({
      onExtensionStatus: (status) => {
        statuses.push(status);
      },
    } satisfies GatewayBridge);
    const { socket } = pairSocket(core, store);
    socket.emitClose();
    expect(statuses.map((status) => status.connected)).toEqual([0, 1, 0]);
  });

  it("ignores invalid frames and mismatched protocol versions", () => {
    const store = makeStore();
    const { core, traces } = makeCore(store);
    const socket = makeFakeSocket();
    core.acceptSocket(socket);
    socket.emitMessage("not json");
    expect(socket.frames).toHaveLength(0);
    socket.emitMessage(JSON.stringify(helloFrame({ protocolVersion: 99 })));
    expect(socket.closed).toBe(true);
    expect(traces.length).toBeGreaterThan(0);
  });
});
