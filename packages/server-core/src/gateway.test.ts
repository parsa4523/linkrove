// Gateway core tests: localhost auto-pairing, per-profile client registry,
// early-batch buffering before renderer ready, and ack routing — with fake sockets.
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { PROTOCOL_VERSION, parseFrame } from "@bookmark/extension-protocol";
import type { ClientHello, WireMessage } from "@bookmark/extension-protocol";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { makeConfigLayer } from "./config.ts";
import {
  ExtensionGateway,
  frameText,
  isAllowedExtensionOrigin,
  isKnownClient,
  makeExtensionGatewayLive,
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
import { LoggerLive } from "./logger.ts";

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
  const errorListeners: ((data: unknown) => void)[] = [];
  const poolFor = (event: GatewaySocketEvent) => {
    if (event === "message") {
      return messageListeners;
    }
    if (event === "error") {
      return errorListeners;
    }
    return closeListeners;
  };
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
      const pool = poolFor(event);
      const index = pool.indexOf(listener);
      if (index !== -1) {
        pool.splice(index, 1);
      }
    },
    on: (event: GatewaySocketEvent, listener: (data: unknown) => void) => {
      poolFor(event).push(listener);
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

  it("re-enables sensorBatch buffering after markRendererUnready", () => {
    const { core } = makeCore();
    const received: string[] = [];
    core.setBridge({
      onSensorBatch: (batch) => {
        received.push(batch.batchId);
      },
    });
    const { clientId, socket } = connectClient(core, "chrome", "prof-1");
    core.markRendererReady();

    socket.emitMessage(
      JSON.stringify({
        _tag: "sensorBatch",
        batchId: "live-1",
        browser: "chrome",
        browserClientId: clientId,
        ops: [],
        v: 1,
      })
    );
    expect(received).toEqual(["live-1"]);

    core.markRendererUnready();
    socket.emitMessage(
      JSON.stringify({
        _tag: "sensorBatch",
        batchId: "parked-2",
        browser: "chrome",
        browserClientId: clientId,
        ops: [],
        v: 1,
      })
    );
    expect(received).toEqual(["live-1"]);

    core.markRendererReady();
    expect(received).toEqual(["live-1", "parked-2"]);
  });

  it("cleans up previous browserClientId when a socket re-sends clientHello with a new identity", () => {
    const { core } = makeCore();
    const { clientId: firstId, socket } = connectClient(
      core,
      "chrome",
      "prof-1"
    );
    expect(core.connectedCount()).toBe(1);

    socket.emitMessage(
      JSON.stringify(helloFrame({ browser: "chrome", profileAlias: "prof-2" }))
    );
    const hellos = socket.frames.filter(
      (frame) => frame._tag === "serverHello"
    );
    expect(hellos).toHaveLength(2);
    const secondId =
      hellos[1]?._tag === "serverHello" ? hellos[1].browserClientId : "";
    expect(secondId).not.toBe(firstId);
    expect(core.connectedCount()).toBe(1);
    expect(core.connections().map((c) => c.browserClientId)).toEqual([
      secondId,
    ]);
  });

  it("decodes Buffer, Buffer[], and ArrayBuffer frames via frameText", () => {
    const sample = '{"_tag":"ping","t":1,"v":1}';
    const buf = Buffer.from(sample, "utf-8");
    expect(frameText(buf)).toBe(sample);
    expect(frameText([buf.subarray(0, 10), buf.subarray(10)])).toBe(sample);
    const ab = buf.buffer.slice(
      buf.byteOffset,
      buf.byteOffset + buf.byteLength
    );
    expect(frameText(ab)).toBe(sample);
  });
});

const tryOpenWithOrigin = async (
  port: number,
  origin?: string
): Promise<boolean> => {
  const controller = new AbortController();
  const ws = new WebSocket(
    `ws://127.0.0.1:${String(port)}/`,
    origin === undefined ? {} : { origin }
  );
  const timer = setTimeout(() => controller.abort(), 3000);
  ws.once("close", () => controller.abort());
  ws.once("error", () => controller.abort());
  ws.once("unexpected-response", () => {
    ws.terminate();
    controller.abort();
  });
  try {
    await once(ws, "open", { signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
    ws.close();
  }
};

describe("CSWSH origin protection", () => {
  it("classifies allowed vs web origins", () => {
    expect(isAllowedExtensionOrigin()).toBe(true);
    expect(isAllowedExtensionOrigin("chrome-extension://abcdef")).toBe(true);
    expect(isAllowedExtensionOrigin("moz-extension://1234-5678")).toBe(true);
    expect(isAllowedExtensionOrigin("safari-web-extension://9999")).toBe(true);
    expect(isAllowedExtensionOrigin("https://evil.example")).toBe(false);
    expect(isAllowedExtensionOrigin("http://localhost:3000")).toBe(false);
    expect(isAllowedExtensionOrigin("file:///etc/passwd")).toBe(false);
    expect(isAllowedExtensionOrigin("null")).toBe(false);
  });

  it("rejects web-origin WebSocket upgrades and allows extension / non-browser clients", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gateway-cswsh-"));
    try {
      const configLayer = makeConfigLayer({ userDataDir: dir });
      const layer = makeExtensionGatewayLive({ port: 0 }).pipe(
        Layer.provide(
          Layer.merge(configLayer, LoggerLive.pipe(Layer.provide(configLayer)))
        )
      );

      await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* verifyOrigins() {
            const gateway = yield* ExtensionGateway;
            expect(
              yield* Effect.promise(() =>
                tryOpenWithOrigin(gateway.port, "https://evil.example")
              )
            ).toBe(false);
            expect(
              yield* Effect.promise(() =>
                tryOpenWithOrigin(gateway.port, "http://127.0.0.1:8080")
              )
            ).toBe(false);
            expect(
              yield* Effect.promise(() =>
                tryOpenWithOrigin(gateway.port, "chrome-extension://testext")
              )
            ).toBe(true);
            expect(
              yield* Effect.promise(() => tryOpenWithOrigin(gateway.port))
            ).toBe(true);
          }),
          layer
        )
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
