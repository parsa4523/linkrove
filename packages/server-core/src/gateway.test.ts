// Gateway core tests: localhost auto-pairing, per-profile client registry,
// early-batch buffering before renderer ready, and ack routing — with fake sockets.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { PROTOCOL_VERSION, parseFrame } from "@bookmark/extension-protocol";
import type { ClientHello, WireMessage } from "@bookmark/extension-protocol";
import { describe, expect, it } from "vitest";

import {
  isKnownClient,
  makeGatewayCore,
  pairingKey,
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
  const core = makeGatewayCore({
    deviceName: () => "test-device",
    loadPairedClients: () => ({ clients: { ...store.file.clients } }),
    persistPairedClients: (file) => {
      store.file = { clients: { ...file.clients } };
    },
  });
  return { core, store };
};

const helloFrame = (
  overrides: Partial<typeof ClientHello.Type> = {}
): typeof ClientHello.Type => ({
  _tag: "clientHello",
  browser: "chrome",
  browserClientId: null,
  extensionId: "ext-1",
  profileAlias: "prof-1",
  protocolVersion: PROTOCOL_VERSION,
  v: PROTOCOL_VERSION,
  ...overrides,
});

const connectClient = (
  core: ReturnType<typeof makeGatewayCore>,
  browser: "chrome" | "firefox",
  profileAlias: string
): { socket: FakeSocket; clientId: string } => {
  const socket = makeFakeSocket();
  core.acceptSocket(socket);
  socket.emitMessage(JSON.stringify(helloFrame({ browser, profileAlias })));
  const hello = socket.frames.find((frame) => frame._tag === "serverHello");
  if (hello === undefined || hello._tag !== "serverHello") {
    throw new Error("expected serverHello");
  }
  return { clientId: hello.browserClientId, socket };
};

describe("paired clients persistence", () => {
  it("roundtrips paired clients file and derives stable client ids", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gateway-paired-"));
    try {
      const filePath = path.join(dir, "paired-clients.json");
      const file = readPairedClients(filePath);
      const id1 = stableClientId(file, "chrome", "prof-1");
      const id2 = stableClientId(file, "chrome", "prof-1");
      expect(id1).toBe(id2);
      expect(isKnownClient(file, "chrome", "prof-1", id1)).toBe(true);
      expect(isKnownClient(file, "chrome", "prof-1", "other")).toBe(false);

      writePairedClients(filePath, file);
      const reloaded = readPairedClients(filePath);
      expect(reloaded.clients[pairingKey("chrome", "prof-1")]).toBe(id1);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("makeGatewayCore", () => {
  it("auto-pairs on clientHello and keeps distinct ids per profileAlias", () => {
    const { core } = makeCore();
    const first = connectClient(core, "chrome", "prof-1");
    const second = connectClient(core, "chrome", "prof-2");
    expect(first.clientId).not.toBe(second.clientId);
    expect(first.socket.closed).toBe(false);
    expect(core.connectedCount()).toBe(2);
  });

  it("evicts an older socket when the same browserClientId reconnects", () => {
    const { core } = makeCore();
    const first = connectClient(core, "chrome", "prof-1");
    const second = connectClient(core, "chrome", "prof-1");
    expect(second.clientId).toBe(first.clientId);
    expect(first.socket.closed).toBe(true);
    expect(core.connectedCount()).toBe(1);
  });

  it("broadcasts ownerId updates via serverHello", () => {
    const { core } = makeCore();
    const { socket } = connectClient(core, "chrome", "prof-1");
    core.setOwnerId("owner-abc");
    const hellos = socket.frames.filter(
      (frame) => frame._tag === "serverHello"
    );
    expect(hellos).toHaveLength(2);
    const [, latest] = hellos;
    if (latest?._tag === "serverHello") {
      expect(latest.ownerId).toBe("owner-abc");
    }
  });

  it("buffers sensorBatches until markRendererReady and routes acks back", () => {
    const { core } = makeCore();
    const received: string[] = [];
    const statuses: GatewayStatus[] = [];
    const bridge: GatewayBridge = {
      onExtensionStatus: (status) => {
        statuses.push(status);
      },
      onSensorBatch: (batch) => {
        received.push(batch.batchId);
      },
    };
    core.setBridge(bridge);
    const { clientId, socket } = connectClient(core, "chrome", "prof-1");

    socket.emitMessage(
      JSON.stringify({
        _tag: "sensorBatch",
        batchId: "early-1",
        browser: "chrome",
        browserClientId: clientId,
        ops: [],
        v: 1,
      })
    );
    expect(received).toEqual([]);

    core.markRendererReady();
    expect(received).toEqual(["early-1"]);

    core.sendSensorBatchAck({
      _tag: "sensorBatchAck",
      batchId: "early-1",
      browserClientId: clientId,
      ok: true,
      paused: false,
      skippedCount: 0,
      v: 1,
    });
    const ack = socket.frames.find((f) => f._tag === "sensorBatchAck");
    expect(ack?._tag).toBe("sensorBatchAck");
    expect(statuses.at(-1)?.connected).toBe(1);
    expect(statuses.at(-1)?.clients.map((c) => c.browserClientId)).toEqual([
      clientId,
    ]);
    expect(core.status().connected).toBe(1);
  });

  it("responds to ping with pong and closes on version mismatch", () => {
    const { core } = makeCore();
    const { socket } = connectClient(core, "firefox", "prof-fx");
    socket.emitMessage(JSON.stringify({ _tag: "ping", t: 42, v: 1 }));
    expect(socket.frames.some((f) => f._tag === "pong" && f.t === 42)).toBe(
      true
    );

    const bad = makeFakeSocket();
    core.acceptSocket(bad);
    bad.emitMessage(JSON.stringify(helloFrame({ protocolVersion: 99 })));
    expect(bad.closed).toBe(true);
  });
});
