/* oxlint-disable max-classes-per-file, unicorn/throw-new-error -- TaggedError idiom is extends-based */
// ExtensionGateway service: `ws` WebSocketServer bound to 127.0.0.1 on the
// extension port. Auto-pairs local browser extensions by (browser,
// profileAlias), buffers incoming SensorBatches until the renderer mounts, and
// routes SensorBatchAck replies back by browserClientId.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";

import {
  PROTOCOL_VERSION,
  encodeFrame,
  parseFrame,
} from "@linkrove/extension-protocol";
import type {
  Browser,
  ClientHelloMessage,
  SensorBatchAckMessage,
  SensorBatchMessage,
  WireMessage,
} from "@linkrove/extension-protocol";
import { Context, Effect, Layer, Schema } from "effect";
import { WebSocketServer } from "ws";

import { Config } from "./config.ts";
import { Logger } from "./logger.ts";

export const PENDING_SENSOR_LIMIT = 200;
export const MAX_EXTENSION_WS_PAYLOAD = 4 * 1024 * 1024;

const ALLOWED_EXTENSION_ORIGIN_PREFIXES = [
  "chrome-extension://",
  "moz-extension://",
  "safari-web-extension://",
] as const;

/**
 * CSWSH guard: allow browser extension origins and non-browser clients (no
 * Origin header), while strictly rejecting web origins (`http://`, `https://`,
 * `file://`, `"null"`, etc.).
 */
export const isAllowedExtensionOrigin = (origin?: string): boolean => {
  if (origin === undefined || origin === "") {
    return true;
  }
  const lower = origin.toLowerCase();
  return ALLOWED_EXTENSION_ORIGIN_PREFIXES.some((prefix) =>
    lower.startsWith(prefix)
  );
};

export interface PairedClientsFile {
  clients: Record<string, string>;
}

const PairedClientsSchema = Schema.Struct({
  clients: Schema.Record(Schema.String, Schema.String),
});

const decodePairedClients = Schema.decodeUnknownSync(PairedClientsSchema);

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
  const tmpPath = `${filePath}.tmp-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(file)}\n`, "utf-8");
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore temp cleanup failure.
    }
    throw error;
  }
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

export type GatewaySocketEvent = "close" | "error" | "message";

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

export interface GatewayConnectionInfo {
  readonly browser: Browser;
  readonly browserClientId: string;
  readonly profileAlias: string;
}

export interface GatewayStatus {
  readonly clients: readonly GatewayConnectionInfo[];
  readonly connected: number;
}

export interface GatewayBridge {
  readonly onExtensionStatus?: (status: GatewayStatus) => void;
  readonly onSensorBatch?: (batch: SensorBatchMessage) => void;
}

interface ConnectionEntry {
  browser: Browser | null;
  browserClientId: string | null;
  paired: boolean;
  profileAlias: string | null;
  readonly socket: GatewaySocketLike;
}

export interface GatewayCoreArgs {
  readonly deviceName: () => string;
  readonly loadPairedClients: () => PairedClientsFile;
  readonly persistPairedClients: (file: PairedClientsFile) => void;
  readonly trace?: (message: string) => void;
}

export interface GatewayCore {
  readonly acceptSocket: (socket: GatewaySocketLike) => void;
  readonly connectedCount: () => number;
  readonly connections: () => GatewayConnectionInfo[];
  readonly markRendererReady: () => void;
  readonly markRendererUnready: () => void;
  readonly sendSensorBatchAck: (ack: SensorBatchAckMessage) => void;
  readonly setBridge: (bridge: GatewayBridge) => void;
  readonly setOwnerId: (ownerId: string | null) => void;
  readonly status: () => GatewayStatus;
  readonly stop: () => void;
}

export const frameText = (data: unknown): string => {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf-8");
  }
  if (Array.isArray(data)) {
    const buffers = data.map((part) => {
      if (Buffer.isBuffer(part)) {
        return part;
      }
      if (part instanceof ArrayBuffer) {
        return Buffer.from(part);
      }
      if (ArrayBuffer.isView(part)) {
        return Buffer.from(part.buffer, part.byteOffset, part.byteLength);
      }
      return Buffer.from(String(part), "utf-8");
    });
    return Buffer.concat(buffers).toString("utf-8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf-8");
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
      "utf-8"
    );
  }
  return String(data);
};

export const makeGatewayCore = (args: GatewayCoreArgs): GatewayCore => {
  const sockets = new Map<GatewaySocketLike, ConnectionEntry>();
  const byClientId = new Map<string, ConnectionEntry>();
  let bridge: GatewayBridge = {};
  let currentOwnerId: string | null = null;
  let rendererReady = false;
  let pendingSensorBatches: SensorBatchMessage[] = [];

  const trace = (message: string): void => {
    args.trace?.(message);
  };

  const connections = (): GatewayConnectionInfo[] => {
    const infos: GatewayConnectionInfo[] = [];
    for (const [browserClientId, entry] of byClientId) {
      if (entry.browser !== null && entry.profileAlias !== null) {
        infos.push({
          browser: entry.browser,
          browserClientId,
          profileAlias: entry.profileAlias,
        });
      }
    }
    return infos;
  };

  const currentStatus = (): GatewayStatus => {
    const clients = connections();
    return { clients, connected: clients.length };
  };

  const statusChanged = (): void => {
    bridge.onExtensionStatus?.(currentStatus());
  };

  const send = (entry: ConnectionEntry, message: WireMessage): void => {
    try {
      entry.socket.send(encodeFrame(message));
    } catch (error) {
      trace(`gateway send failed: ${errorMessage(error)}`);
    }
  };

  const sendHello = (entry: ConnectionEntry, browserClientId: string): void => {
    send(entry, {
      _tag: "serverHello",
      browserClientId,
      deviceName: args.deviceName(),
      ownerId: currentOwnerId,
      v: PROTOCOL_VERSION,
    });
  };

  const drainPendingSensors = (): void => {
    if (!rendererReady || bridge.onSensorBatch === undefined) {
      return;
    }
    if (pendingSensorBatches.length === 0) {
      return;
    }
    const parked = pendingSensorBatches;
    pendingSensorBatches = [];
    for (const batch of parked) {
      bridge.onSensorBatch(batch);
    }
  };

  const register = (
    entry: ConnectionEntry,
    browser: Browser,
    profileAlias: string,
    browserClientId: string
  ): void => {
    // If this socket previously registered under another browserClientId, clean up the stale entry.
    if (
      entry.browserClientId !== null &&
      entry.browserClientId !== browserClientId &&
      byClientId.get(entry.browserClientId) === entry
    ) {
      byClientId.delete(entry.browserClientId);
    }
    const previous = byClientId.get(browserClientId);
    if (previous !== undefined && previous !== entry) {
      previous.browserClientId = null;
      previous.paired = false;
      previous.socket.close();
      sockets.delete(previous.socket);
    }
    entry.browser = browser;
    entry.browserClientId = browserClientId;
    entry.paired = true;
    entry.profileAlias = profileAlias;
    byClientId.set(browserClientId, entry);
    statusChanged();
  };

  const handleClientHello = (
    entry: ConnectionEntry,
    hello: ClientHelloMessage
  ): void => {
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
    const browserClientId =
      known && hello.browserClientId !== null
        ? hello.browserClientId
        : stableClientId(file, hello.browser, hello.profileAlias);
    if (!known) {
      args.persistPairedClients(file);
    }
    register(entry, hello.browser, hello.profileAlias, browserClientId);
    sendHello(entry, browserClientId);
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
    if (!rendererReady || bridge.onSensorBatch === undefined) {
      pendingSensorBatches.push(batch);
      if (pendingSensorBatches.length > PENDING_SENSOR_LIMIT) {
        pendingSensorBatches.splice(
          0,
          pendingSensorBatches.length - PENDING_SENSOR_LIMIT
        );
      }
      return;
    }
    bridge.onSensorBatch(batch);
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
      case "ping": {
        send(entry, { _tag: "pong", t: message.t, v: PROTOCOL_VERSION });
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

  return {
    acceptSocket: (socket) => {
      const entry: ConnectionEntry = {
        browser: null,
        browserClientId: null,
        paired: false,
        profileAlias: null,
        socket,
      };
      sockets.set(socket, entry);
      socket.on("message", (data) => {
        handleMessage(entry, data);
      });
      socket.on("error", (error) => {
        trace(`gateway socket error: ${errorMessage(error)}`);
      });
      socket.on("close", () => {
        sockets.delete(socket);
        if (entry.browserClientId !== null) {
          if (byClientId.get(entry.browserClientId) === entry) {
            byClientId.delete(entry.browserClientId);
          }
          entry.browserClientId = null;
          entry.paired = false;
          statusChanged();
        }
      });
    },
    connectedCount: () => byClientId.size,
    connections,
    markRendererReady: () => {
      rendererReady = true;
      statusChanged();
      drainPendingSensors();
    },
    markRendererUnready: () => {
      rendererReady = false;
    },
    sendSensorBatchAck: (ack) => {
      const target = byClientId.get(ack.browserClientId);
      if (target === undefined) {
        trace(`sensorBatchAck has no connection: ${ack.batchId}`);
        return;
      }
      send(target, ack);
    },
    setBridge: (next) => {
      bridge = next;
      statusChanged();
      drainPendingSensors();
    },
    setOwnerId: (ownerId) => {
      currentOwnerId = ownerId;
      for (const [browserClientId, entry] of byClientId) {
        sendHello(entry, browserClientId);
      }
    },
    status: currentStatus,
    stop: () => {
      for (const entry of sockets.values()) {
        entry.socket.close();
      }
      sockets.clear();
      byClientId.clear();
      pendingSensorBatches = [];
    },
  };
};

export class GatewayError extends Schema.TaggedError<GatewayError>()(
  "GatewayError",
  { cause: Schema.Defect(), message: Schema.String }
) {}

export interface ExtensionGatewayService {
  readonly connections: () => GatewayConnectionInfo[];
  readonly markRendererReady: () => Effect.Effect<void>;
  readonly markRendererUnready: () => Effect.Effect<void>;
  readonly port: number;
  readonly sendSensorBatchAck: (
    ack: SensorBatchAckMessage
  ) => Effect.Effect<void>;
  readonly setOwnerId: (ownerId: string | null) => Effect.Effect<void>;
  readonly setRendererBridge: (bridge: GatewayBridge) => void;
  readonly start: () => Effect.Effect<void, GatewayError>;
  readonly status: () => GatewayStatus;
  readonly stop: () => Effect.Effect<void>;
}

export class ExtensionGateway extends Context.Service<
  ExtensionGateway,
  ExtensionGatewayService
>()("linkrove/server-core/ExtensionGateway") {}

export interface ExtensionGatewayLayerArgs {
  /** Override only for tests; defaults to config.ports.extension. */
  readonly port?: number;
}

const listenWebSocketServer = (
  port: number
): Effect.Effect<WebSocketServer, GatewayError> =>
  Effect.callback<WebSocketServer, GatewayError>((resume) => {
    const wss = new WebSocketServer({
      host: "127.0.0.1",
      maxPayload: MAX_EXTENSION_WS_PAYLOAD,
      port,
      verifyClient: (info: { readonly origin: string }) =>
        isAllowedExtensionOrigin(info.origin),
    });

    const detach = (): void => {
      wss.removeAllListeners("listening");
      wss.removeAllListeners("error");
    };

    const onListening = (): void => {
      detach();
      resume(Effect.succeed(wss));
    };

    const onError = (error: Error): void => {
      detach();
      try {
        wss.close();
      } catch {
        // Ignore close errors after bind failure.
      }
      resume(
        Effect.fail(
          new GatewayError({
            cause: error,
            message: `extension gateway failed to bind port ${String(port)}: ${error.message}`,
          })
        )
      );
    };

    wss.once("listening", onListening);
    wss.once("error", onError);

    return Effect.sync(() => {
      detach();
      try {
        wss.close();
      } catch {
        // Ignore close errors on interrupt.
      }
    });
  });

export const makeExtensionGatewayLive = (
  args: ExtensionGatewayLayerArgs = {}
): Layer.Layer<ExtensionGateway, GatewayError, Config | Logger> =>
  Layer.effect(
    ExtensionGateway,
    Effect.gen(function* ExtensionGatewayLive() {
      const config = yield* Config;
      const logger = yield* Logger;
      const requestedPort = args.port ?? config.ports.extension;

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
        trace: (message) => {
          logger.debug(message);
        },
      });

      const server = yield* Effect.acquireRelease(
        listenWebSocketServer(requestedPort),
        (wss) =>
          Effect.sync(() => {
            core.stop();
            for (const client of wss.clients) {
              client.terminate();
            }
            wss.close();
          })
      );
      server.on("connection", (socket) => {
        socket.on("error", (error) => {
          logger.warn("extension gateway socket error", {
            error: error.message,
          });
        });
        core.acceptSocket(socket as unknown as GatewaySocketLike);
      });
      server.on("error", (error) => {
        logger.error("extension gateway server error", {
          error: error.message,
        });
      });

      const addr = server.address() as AddressInfo | null;
      const boundPort = addr?.port ?? requestedPort;
      logger.info(`extension gateway listening on port ${String(boundPort)}`);

      return ExtensionGateway.of({
        connections: () => core.connections(),
        markRendererReady: Effect.fn("ExtensionGateway.markRendererReady")(
          function* markRendererReady() {
            yield* Effect.sync(() => {
              core.markRendererReady();
            });
          }
        ),
        markRendererUnready: Effect.fn("ExtensionGateway.markRendererUnready")(
          function* markRendererUnready() {
            yield* Effect.sync(() => {
              core.markRendererUnready();
            });
          }
        ),
        port: boundPort,
        sendSensorBatchAck: Effect.fn("ExtensionGateway.sendSensorBatchAck")(
          function* sendSensorBatchAck(ack: SensorBatchAckMessage) {
            yield* Effect.sync(() => {
              core.sendSensorBatchAck(ack);
            });
          }
        ),
        setOwnerId: Effect.fn("ExtensionGateway.setOwnerId")(
          function* setOwnerId(ownerId: string | null) {
            yield* Effect.sync(() => {
              core.setOwnerId(ownerId);
            });
          }
        ),
        setRendererBridge: (bridge) => {
          core.setBridge(bridge);
        },
        start: Effect.fn("ExtensionGateway.start")(function* start() {
          yield* Effect.sync(() => {
            logger.info("extension gateway started", {
              connected: core.connectedCount(),
            });
          });
        }),
        status: () => core.status(),
        stop: Effect.fn("ExtensionGateway.stop")(function* stop() {
          yield* Effect.sync(() => {
            core.stop();
            for (const client of server.clients) {
              client.terminate();
            }
            server.close();
          });
        }),
      });
    })
  );

export const ExtensionGatewayLive: Layer.Layer<
  ExtensionGateway,
  GatewayError,
  Config | Logger
> = makeExtensionGatewayLive();
