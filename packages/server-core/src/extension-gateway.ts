/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// ExtensionGateway service: `ws` WebSocketServer on the extension port.
// Handles pairing (token file), a connection registry keyed by browserClientId,
// per-client replay buffers, actuator fan-out (skipping the origin client) and
// ack forwarding to/from the renderer bridge.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import {
  PROTOCOL_VERSION,
  encodeFrame,
  parseFrame,
} from "@bookmark/extension-protocol";
import type {
  WireMessage,
  ActuatorBatch,
  Browser,
  ClientHello,
  OpAck,
  PairRequest,
  ReplayRequest,
  SensorBatch,
  SensorBatchAck,
} from "@bookmark/extension-protocol";
import { Context, Effect, Layer, Schema } from "effect";
import { WebSocketServer } from "ws";

import { Config, tokenMatches } from "./config.ts";
import { Logger } from "./logger.ts";
import { errorMessage } from "./ports.ts";

type ActuatorBatchMessage = typeof ActuatorBatch.Type;
type ClientHelloMessage = typeof ClientHello.Type;
type OpAckMessage = typeof OpAck.Type;
type PairRequestMessage = typeof PairRequest.Type;
type ReplayRequestMessage = typeof ReplayRequest.Type;
type SensorBatchAckMessage = typeof SensorBatchAck.Type;
type SensorBatchMessage = typeof SensorBatch.Type;

export const REPLAY_BUFFER_LIMIT = 200;

/** Max actuator batches parked while no paired client is connected. */
export const ACTUATOR_PARK_LIMIT = 100;

export interface PairedClientsFile {
  clients: Record<string, string>;
}

const PairedClientsSchema = Schema.Struct({
  clients: Schema.Record(Schema.String, Schema.String),
});

const decodePairedClients = Schema.decodeUnknownSync(PairedClientsSchema);

export const pairingKey = (browser: string, profileAlias: string): string =>
  `${browser}:${profileAlias}`;

export const emptyPairedClients = (): PairedClientsFile => ({ clients: {} });

export const readPairedClients = (filePath: string): PairedClientsFile => {
  if (!existsSync(filePath)) {
    return emptyPairedClients();
  }
  try {
    const decoded = decodePairedClients(
      JSON.parse(readFileSync(filePath, "utf-8"))
    );
    return { clients: { ...decoded.clients } };
  } catch {
    return emptyPairedClients();
  }
};

export const writePairedClients = (
  filePath: string,
  file: PairedClientsFile
): void => {
  writeFileSync(filePath, `${JSON.stringify(file)}\n`, "utf-8");
};

/** Get-or-create the stable browserClientId for a browser+profile pair. */
export const stableClientId = (
  file: PairedClientsFile,
  browser: string,
  profileAlias: string
): string => {
  const key = pairingKey(browser, profileAlias);
  const existing = file.clients[key];
  if (existing !== undefined) {
    return existing;
  }
  const created = randomUUID();
  file.clients[key] = created;
  return created;
};

export const isKnownClient = (
  file: PairedClientsFile,
  browser: string,
  profileAlias: string,
  candidateId: string | null
): boolean => {
  if (candidateId === null) {
    return false;
  }
  return file.clients[pairingKey(browser, profileAlias)] === candidateId;
};

export const pairingRequired = (args: {
  readonly knownClientId: boolean;
  readonly tokenValid: boolean;
}): boolean => !args.tokenValid && !args.knownClientId;

/** Bounded per-client replay window of sensor batches. */
export class ReplayBuffer {
  private readonly batches: SensorBatchMessage[] = [];

  contains(batchId: string): boolean {
    return this.batches.some((batch) => batch.batchId === batchId);
  }

  push(...incoming: SensorBatchMessage[]): void {
    this.batches.push(...incoming);
    const overflow = this.batches.length - REPLAY_BUFFER_LIMIT;
    if (overflow > 0) {
      this.batches.splice(0, overflow);
    }
  }

  since(afterBatchId: string | null): SensorBatchMessage[] {
    if (afterBatchId === null) {
      return [...this.batches];
    }
    const index = this.batches.findIndex(
      (batch) => batch.batchId === afterBatchId
    );
    if (index === -1) {
      return [...this.batches];
    }
    return this.batches.slice(index + 1);
  }

  size(): number {
    return this.batches.length;
  }
}

export type GatewaySocketEvent = "close" | "message";

export type GatewaySocketListener = (data: unknown) => void;

export interface GatewaySocketLike {
  readonly close: () => unknown;
  readonly off: (
    event: GatewaySocketEvent,
    listener: GatewaySocketListener
  ) => unknown;
  readonly on: (
    event: GatewaySocketEvent,
    listener: GatewaySocketListener
  ) => unknown;
  readonly send: (data: string) => unknown;
}

export interface GatewayStatus {
  readonly connected: number;
}

export interface GatewayBridge {
  readonly onExtensionStatus?: (status: GatewayStatus) => void;
  readonly onOpAck?: (ack: OpAckMessage) => void;
  readonly onSensorBatch?: (batch: SensorBatchMessage) => void;
}

export interface GatewayConnectionInfo {
  readonly browser: Browser;
  readonly browserClientId: string;
  readonly deviceName: string | null;
  readonly profileAlias: string;
}

interface ConnectionEntry {
  browser: Browser | null;
  browserClientId: string | null;
  deviceName: string | null;
  helloed: boolean;
  paired: boolean;
  profileAlias: string | null;
  readonly replay: ReplayBuffer;
  readonly socket: GatewaySocketLike;
}

export interface GatewayCoreArgs {
  readonly deviceName: () => string;
  readonly loadPairedClients: () => PairedClientsFile;
  readonly persistPairedClients: (file: PairedClientsFile) => void;
  readonly token: () => string;
  readonly trace?: (message: string) => void;
}

export interface GatewayCore {
  readonly acceptSocket: (socket: GatewaySocketLike) => void;
  readonly connectedCount: () => number;
  readonly connections: () => GatewayConnectionInfo[];
  readonly sendActuatorBatch: (batch: ActuatorBatchMessage) => void;
  readonly sendSensorBatchAck: (
    ack: SensorBatchAckMessage,
    browserClientId?: string
  ) => void;
  readonly setBridge: (bridge: GatewayBridge) => void;
  readonly stop: () => void;
}

const frameText = (data: unknown): string => {
  if (typeof data === "string") {
    return data;
  }
  return String(data);
};

export const makeGatewayCore = (args: GatewayCoreArgs): GatewayCore => {
  const sockets = new Map<GatewaySocketLike, ConnectionEntry>();
  const byClientId = new Map<string, ConnectionEntry>();
  let bridge: GatewayBridge = {};
  // Actuator batches emitted while no paired client is connected park here
  // and drain on the next register — the extension reconnects between the
  // renderer's push and its own listen window, and without this the batch
  // is silently lost (the sensor path has a replay buffer; the actuator
  // path had none).
  let pendingActuator: ActuatorBatchMessage[] = [];

  const trace = (message: string): void => {
    args.trace?.(message);
  };

  const statusChanged = (): void => {
    bridge.onExtensionStatus?.({ connected: byClientId.size });
  };

  const send = (entry: ConnectionEntry, message: WireMessage): void => {
    try {
      entry.socket.send(encodeFrame(message));
    } catch (error) {
      trace(`gateway send failed: ${errorMessage(error)}`);
    }
  };

  const drainPendingActuator = (): void => {
    if (pendingActuator.length === 0 || byClientId.size === 0) {
      return;
    }
    const parked = pendingActuator;
    pendingActuator = [];
    for (const batch of parked) {
      for (const entry of byClientId.values()) {
        if (entry.browserClientId !== batch.originClientId) {
          send(entry, batch);
        }
      }
    }
  };

  const register = (
    entry: ConnectionEntry,
    browser: Browser,
    profileAlias: string,
    browserClientId: string
  ): void => {
    const previous = byClientId.get(browserClientId);
    if (previous !== undefined && previous !== entry) {
      previous.browserClientId = null;
      previous.paired = false;
      // The evicted socket stays connected otherwise and could re-hello to
      // steal the id back.
      previous.socket.close();
      sockets.delete(previous.socket);
    }
    entry.browser = browser;
    entry.browserClientId = browserClientId;
    entry.paired = true;
    entry.profileAlias = profileAlias;
    byClientId.set(browserClientId, entry);
    statusChanged();
    drainPendingActuator();
  };

  const handleClientHello = (
    entry: ConnectionEntry,
    hello: ClientHelloMessage
  ): void => {
    entry.helloed = true;
    entry.browser = hello.browser;
    entry.profileAlias = hello.profileAlias;
    if (hello.protocolVersion !== PROTOCOL_VERSION) {
      trace(`unsupported protocol version: ${String(hello.protocolVersion)}`);
      entry.socket.close();
      return;
    }
    const file = args.loadPairedClients();
    const known = isKnownClient(
      file,
      hello.browser,
      hello.profileAlias,
      hello.browserClientId
    );
    const expected = args.token();
    const tokenValid =
      hello.pairingToken !== null && tokenMatches(hello.pairingToken, expected);
    if (known || tokenValid) {
      const browserClientId =
        known && hello.browserClientId !== null
          ? hello.browserClientId
          : stableClientId(file, hello.browser, hello.profileAlias);
      if (!known) {
        args.persistPairedClients(file);
      }
      register(entry, hello.browser, hello.profileAlias, browserClientId);
      send(entry, {
        _tag: "serverHello",
        deviceName: args.deviceName(),
        pairingRequired: false,
        v: PROTOCOL_VERSION,
      });
      return;
    }
    send(entry, {
      _tag: "serverHello",
      deviceName: args.deviceName(),
      pairingRequired: pairingRequired({ knownClientId: known, tokenValid }),
      v: PROTOCOL_VERSION,
    });
  };

  const handlePairRequest = (
    entry: ConnectionEntry,
    request: PairRequestMessage
  ): void => {
    if (entry.browser === null || entry.profileAlias === null) {
      send(entry, {
        _tag: "pairRejected",
        reason: "clientHello required before pairRequest",
        v: PROTOCOL_VERSION,
      });
      return;
    }
    if (!tokenMatches(request.pairingToken, args.token())) {
      send(entry, {
        _tag: "pairRejected",
        reason: "invalid pairing token",
        v: PROTOCOL_VERSION,
      });
      return;
    }
    const file = args.loadPairedClients();
    const browserClientId = stableClientId(
      file,
      entry.browser,
      entry.profileAlias
    );
    args.persistPairedClients(file);
    entry.deviceName = request.deviceName;
    register(entry, entry.browser, entry.profileAlias, browserClientId);
    send(entry, {
      _tag: "pairAccepted",
      browserClientId,
      deviceName: args.deviceName(),
      v: PROTOCOL_VERSION,
    });
  };

  const handleSensorBatch = (
    entry: ConnectionEntry,
    batch: SensorBatchMessage
  ): void => {
    if (!entry.paired || entry.browserClientId === null) {
      return;
    }
    if (batch.browserClientId !== entry.browserClientId) {
      trace(`sensorBatch client mismatch: ${batch.browserClientId}`);
      return;
    }
    entry.replay.push(batch);
    bridge.onSensorBatch?.(batch);
  };

  const handleReplayRequest = (
    entry: ConnectionEntry,
    request: ReplayRequestMessage
  ): void => {
    if (!entry.paired || entry.browserClientId === null) {
      return;
    }
    for (const batch of entry.replay.since(request.afterBatchId)) {
      send(entry, batch);
    }
  };

  const handleMessage = (entry: ConnectionEntry, data: unknown): void => {
    const frame = parseFrame(frameText(data));
    if (!frame.ok) {
      trace(`invalid frame: ${frame.error}`);
      return;
    }
    const message = frame.value;
    switch (message._tag) {
      case "clientHello": {
        handleClientHello(entry, message);
        break;
      }
      case "opAck": {
        if (entry.paired) {
          bridge.onOpAck?.(message);
        }
        break;
      }
      case "pairRequest": {
        handlePairRequest(entry, message);
        break;
      }
      case "ping": {
        send(entry, { _tag: "pong", t: message.t, v: PROTOCOL_VERSION });
        break;
      }
      case "replayRequest": {
        handleReplayRequest(entry, message);
        break;
      }
      case "sensorBatch": {
        handleSensorBatch(entry, message);
        break;
      }
      default: {
        break;
      }
    }
  };

  const findEntryByBatchId = (batchId: string): ConnectionEntry | undefined => {
    for (const entry of byClientId.values()) {
      if (entry.replay.contains(batchId)) {
        return entry;
      }
    }
    return undefined;
  };

  return {
    acceptSocket: (socket) => {
      const entry: ConnectionEntry = {
        browser: null,
        browserClientId: null,
        deviceName: null,
        helloed: false,
        paired: false,
        profileAlias: null,
        replay: new ReplayBuffer(),
        socket,
      };
      sockets.set(socket, entry);
      socket.on("message", (data) => {
        handleMessage(entry, data);
      });
      socket.on("close", () => {
        sockets.delete(socket);
        if (entry.browserClientId !== null) {
          byClientId.delete(entry.browserClientId);
          entry.browserClientId = null;
          entry.paired = false;
          statusChanged();
        }
      });
    },
    connectedCount: () => byClientId.size,
    connections: () => {
      const infos: GatewayConnectionInfo[] = [];
      for (const [browserClientId, entry] of byClientId) {
        if (entry.browser !== null && entry.profileAlias !== null) {
          infos.push({
            browser: entry.browser,
            browserClientId,
            deviceName: entry.deviceName,
            profileAlias: entry.profileAlias,
          });
        }
      }
      return infos;
    },
    sendActuatorBatch: (batch) => {
      if (byClientId.size === 0) {
        pendingActuator.push(batch);
        if (pendingActuator.length > ACTUATOR_PARK_LIMIT) {
          pendingActuator.splice(
            0,
            pendingActuator.length - ACTUATOR_PARK_LIMIT
          );
        }
        return;
      }
      let delivered = false;
      for (const entry of byClientId.values()) {
        if (entry.browserClientId !== batch.originClientId) {
          send(entry, batch);
          delivered = true;
        }
      }
      // Every connected client was the origin (single-browser setup mid
      // reconnect): park instead of dropping.
      if (!delivered) {
        pendingActuator.push(batch);
        if (pendingActuator.length > ACTUATOR_PARK_LIMIT) {
          pendingActuator.splice(
            0,
            pendingActuator.length - ACTUATOR_PARK_LIMIT
          );
        }
      }
    },
    sendSensorBatchAck: (ack, browserClientId) => {
      const target =
        browserClientId === undefined
          ? findEntryByBatchId(ack.batchId)
          : (byClientId.get(browserClientId) ??
            findEntryByBatchId(ack.batchId));
      if (target === undefined) {
        trace(`sensorBatchAck has no connection: ${ack.batchId}`);
        return;
      }
      send(target, ack);
    },
    setBridge: (next) => {
      bridge = next;
      statusChanged();
    },
    stop: () => {
      for (const entry of sockets.values()) {
        entry.socket.close();
      }
      sockets.clear();
      byClientId.clear();
      pendingActuator = [];
    },
  };
};

export class GatewayError extends Schema.TaggedError<GatewayError>()(
  "GatewayError",
  { cause: Schema.Defect(), message: Schema.String }
) {}

export interface ExtensionGatewayService {
  readonly connections: () => GatewayConnectionInfo[];
  readonly sendActuatorBatch: (
    batch: ActuatorBatchMessage
  ) => Effect.Effect<void>;
  readonly sendSensorBatchAck: (
    ack: SensorBatchAckMessage,
    browserClientId?: string
  ) => Effect.Effect<void>;
  readonly setRendererBridge: (bridge: GatewayBridge) => void;
  readonly start: () => Effect.Effect<void, GatewayError>;
  readonly stop: () => Effect.Effect<void>;
}

export class ExtensionGateway extends Context.Service<
  ExtensionGateway,
  ExtensionGatewayService
>()("bookmark/server-core/ExtensionGateway") {}

export const ExtensionGatewayLive: Layer.Layer<
  ExtensionGateway,
  never,
  Config | Logger
> = Layer.effect(
  ExtensionGateway,
  Effect.gen(function* ExtensionGatewayLive() {
    const config = yield* Config;
    const logger = yield* Logger;

    const core = makeGatewayCore({
      deviceName: () => config.deviceName,
      loadPairedClients: () => {
        try {
          return readPairedClients(config.paths.pairedClientsPath);
        } catch (error) {
          logger.warn("failed to read paired clients", {
            error: errorMessage(error),
          });
          return emptyPairedClients();
        }
      },
      persistPairedClients: (file) => {
        try {
          writePairedClients(config.paths.pairedClientsPath, file);
        } catch (error) {
          logger.warn("failed to persist paired clients", {
            error: errorMessage(error),
          });
        }
      },
      token: () => {
        const token = config.getTokenSync();
        if (token === "") {
          logger.warn("pairing token unreadable; pairing is disabled");
        }
        return token;
      },
      trace: (message) => {
        logger.debug(message);
      },
    });

    const server = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new WebSocketServer({
            host: "127.0.0.1",
            port: config.ports.extension,
          })
      ),
      (wss) =>
        Effect.sync(() => {
          core.stop();
          wss.close();
        })
    );
    server.on("connection", (socket) => {
      core.acceptSocket(socket as unknown as GatewaySocketLike);
    });
    server.on("error", (error) => {
      logger.error("extension gateway server error", { error: error.message });
    });

    logger.info(
      `extension gateway listening on port ${String(config.ports.extension)}`
    );

    return ExtensionGateway.of({
      connections: () => core.connections(),
      sendActuatorBatch: (batch) =>
        Effect.sync(() => {
          core.sendActuatorBatch(batch);
        }),
      sendSensorBatchAck: (ack, browserClientId) =>
        Effect.sync(() => {
          core.sendSensorBatchAck(ack, browserClientId);
        }),
      setRendererBridge: (bridge) => {
        core.setBridge(bridge);
      },
      start: () =>
        Effect.sync(() => {
          logger.info("extension gateway started", {
            connected: core.connectedCount(),
          });
        }),
      stop: () =>
        Effect.sync(() => {
          core.stop();
          server.close();
        }),
    });
  })
);
