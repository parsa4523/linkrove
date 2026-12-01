// SyncCoordinator: unified peer-to-peer sync gateway, TLS + bearer-token
// authentication, ECDH/SAS & QR/code pairing state machine, mDNS + Tailscale
// endpoint resolution, and local loopback WS bridge for Evolu's SharedWorker.
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import type { TLSSocket } from "node:tls";
import { promisify } from "node:util";

import { RELAY_PORT } from "@bookmark/extension-protocol";
import { parseOwnerIdFromOwnerWebSocketTransportUrl } from "@evolu/common/local-first";
import { Context, Duration, Effect, Fiber, Layer, Schema } from "effect";
import { WebSocket, WebSocketServer } from "ws";

import { Config } from "./config.ts";
import { EvoluRelay } from "./evolu-relay.ts";
import { Logger } from "./logger.ts";
import { MdnsDiscovery } from "./mdns.ts";
import type { DiscoveredLanPeer } from "./mdns.ts";
import {
  PAIRING_MAX_CODE_ATTEMPTS,
  PAIRING_TTL_MS,
  computePairingProof,
  decryptPairingPayload,
  derivePairingKeys,
  encodePairingLink,
  encryptPairingPayload,
  formatPairingCode,
  generateEphemeralX25519,
  generatePairingDigits,
  generateSecretToken,
  parsePairingInput,
  tokensEqual,
  verifyPairingProof,
} from "./pairing.ts";
import type { EphemeralKeyPair, PairingLinkPayload } from "./pairing.ts";
import { loadOrCreateSyncIdentity, writeSyncState } from "./sync-identity.ts";
import type {
  CustomRelayRecord,
  PairedPeerRecord,
  PersistedSyncState,
} from "./sync-identity.ts";
import {
  Tailscale,
  isLoopbackAddress,
  isTailscaleAddress,
} from "./tailscale.ts";
import type { TailscaleInfo } from "./tailscale.ts";
import {
  certFingerprintFromDer,
  fingerprintsMatch,
  normalizeFingerprint,
} from "./x509.ts";

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
const MAX_JSON_BODY_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 5000;
const INCOMING_REQUEST_TTL_MS = 2 * 60 * 1000;
const TAILSCALE_REFRESH_INTERVAL_MS = 30_000;
const MAX_WS_FRAME_BYTES = 2 * 1024 * 1024;
const PEER_PATH_PREFIX = "/peer/";
const TOKEN_PATH_PREFIX = "/t/";

export type PeerTransportKind = "lan" | "tailscale" | "offline";

export interface PairedPeerView {
  readonly activeTransport: PeerTransportKind;
  readonly connected: boolean;
  readonly deviceName: string;
  readonly lanAddress: string | null;
  readonly lastError: string | null;
  readonly lastSyncedAt: string | null;
  readonly pairedAt: string;
  readonly peerId: string;
  readonly tailscaleAddress: string | null;
}

export interface NearbyPeerView {
  readonly deviceName: string;
  readonly error: string | null;
  readonly host: string;
  readonly lastSeenAt: string;
  readonly pairingStatus: "idle" | "waitingApproval" | "failed";
  readonly peerId: string;
  readonly port: number;
  readonly sasCode: string | null;
}

export interface ActivePairingSessionView {
  readonly code: string;
  readonly expiresAt: string;
  readonly pairingLink: string;
}

export interface IncomingPairingRequestView {
  readonly deviceName: string;
  readonly expiresAt: string;
  readonly peerId: string;
  readonly remoteAddress: string;
  readonly requestId: string;
  readonly sasCode: string;
}

export interface SyncSnapshot {
  readonly activePairingSession: ActivePairingSessionView | null;
  readonly bridgePort: number;
  readonly customRelays: readonly CustomRelayRecord[];
  readonly desiredRelayUrls: readonly string[];
  readonly deviceName: string;
  readonly fingerprint: string;
  readonly incomingRequests: readonly IncomingPairingRequestView[];
  readonly localRelayUrl: string;
  readonly mdnsActive: boolean;
  readonly mdnsEnabled: boolean;
  readonly mdnsError: string | null;
  readonly nearbyPeers: readonly NearbyPeerView[];
  readonly pairedPeers: readonly PairedPeerView[];
  readonly peerId: string;
  readonly relayPort: number;
  readonly tailscale: TailscaleInfo;
  readonly tailscaleEnabled: boolean;
}

export interface PairingCompletedEvent {
  readonly deviceName: string;
  readonly ownerId: string;
  readonly ownerMnemonic: string;
  readonly peerId: string;
}

export type JoinLibraryResult =
  | {
      readonly deviceName: string;
      readonly kind: "paired";
      readonly ownerId: string;
      readonly ownerMnemonic: string;
      readonly peerId: string;
    }
  | {
      readonly deviceName: string;
      readonly kind: "pendingApproval";
      readonly peerId: string;
      readonly requestId: string;
      readonly sasCode: string;
    }
  | {
      readonly kind: "customRelayAdded";
      readonly relay: CustomRelayRecord;
    };

export interface InitiateNearbyPairingResult {
  readonly deviceName: string;
  readonly peerId: string;
  readonly requestId: string;
  readonly sasCode: string;
}

export interface SyncCoordinatorEvents {
  readonly onPairingCompleted?: (event: PairingCompletedEvent) => void;
  readonly onSnapshot?: (snapshot: SyncSnapshot) => void;
}

export interface SyncCoordinatorService {
  readonly addCustomRelay: (url: string) => Effect.Effect<CustomRelayRecord>;
  readonly approveIncomingRequest: (
    requestId: string,
    ownerMnemonic: string,
    ownerId: string
  ) => Effect.Effect<boolean>;
  readonly cancelPairingSession: () => Effect.Effect<void>;
  readonly declineIncomingRequest: (requestId: string) => Effect.Effect<void>;
  readonly getSnapshot: () => SyncSnapshot;
  readonly joinWithInput: (
    input: string
  ) => Effect.Effect<JoinLibraryResult, Error>;
  readonly pairWithNearbyPeer: (
    peerId: string
  ) => Effect.Effect<InitiateNearbyPairingResult, Error>;
  readonly refreshDiscovery: () => Effect.Effect<SyncSnapshot>;
  readonly removeCustomRelay: (id: string) => Effect.Effect<void>;
  readonly removePairedPeer: (peerId: string) => Effect.Effect<void>;
  readonly setEventSink: (sink: SyncCoordinatorEvents) => void;
  readonly setMdnsEnabled: (enabled: boolean) => Effect.Effect<void>;
  readonly setTailscaleEnabled: (enabled: boolean) => Effect.Effect<void>;
  readonly startPairingSession: (
    ownerMnemonic: string,
    ownerId: string
  ) => Effect.Effect<ActivePairingSessionView>;
}

export class SyncCoordinator extends Context.Service<
  SyncCoordinator,
  SyncCoordinatorService
>()("bookmark/server-core/SyncCoordinator") {}

interface ActivePairingSession {
  readonly code: string;
  readonly digits: string;
  readonly expiresAtMs: number;
  failedAttempts: number;
  readonly ownerId: string;
  readonly ownerMnemonic: string;
  readonly pairingLink: string;
  readonly responderKeys: EphemeralKeyPair;
  readonly sessionId: string;
  readonly sessionToken: string;
}

interface IncomingPairingRequest {
  readonly deviceName: string;
  encryptedPayload: string | null;
  readonly expiresAtMs: number;
  readonly initiatorCertFingerprint: string;
  readonly initiatorLanAddress: string | null;
  readonly initiatorTailscaleAddress: string | null;
  readonly peerId: string;
  readonly pollSecret: string;
  readonly remoteAddress: string;
  readonly requestId: string;
  readonly sasCode: string;
  status: "pending" | "approved" | "declined";
  readonly tunnelKey: Buffer;
}

interface OutboundPairingState {
  deviceName: string;
  error: string | null;
  pairingStatus: "waitingApproval" | "failed";
  readonly peerId: string;
  sasCode: string | null;
}

interface LivePeerRuntime {
  activeTransport: PeerTransportKind;
  connected: boolean;
  lastError: string | null;
  readonly sockets: Set<WebSocket>;
}

// --- Schemas for HTTP JSON payloads ---

const PairProbeResponseSchema = Schema.Struct({
  deviceName: Schema.String,
  hasActiveSession: Schema.Boolean,
  peerId: Schema.String,
  responderPubB64: Schema.NullOr(Schema.String),
  sessionId: Schema.NullOr(Schema.String),
});

const PairInitRequestSchema = Schema.Struct({
  certFingerprint: Schema.String,
  deviceName: Schema.String,
  initiatorPubB64: Schema.String,
  lanAddress: Schema.NullOr(Schema.String),
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const PairInitResponseSchema = Schema.Struct({
  pollSecret: Schema.String,
  requestId: Schema.String,
  responderCertFingerprint: Schema.String,
  responderDeviceName: Schema.String,
  responderPeerId: Schema.String,
  responderPubB64: Schema.String,
  sasCode: Schema.String,
});

const PairStatusResponseSchema = Schema.Struct({
  encryptedPayload: Schema.NullOr(Schema.String),
  status: Schema.Literals(["pending", "approved", "declined", "expired"]),
});

const PairCompleteRequestSchema = Schema.Struct({
  encryptedAck: Schema.String,
});

const PairRedeemRequestSchema = Schema.Struct({
  initiatorCertFingerprint: Schema.String,
  initiatorDeviceName: Schema.String,
  initiatorLanAddress: Schema.NullOr(Schema.String),
  initiatorPeerId: Schema.String,
  initiatorPubB64: Schema.String,
  initiatorTailscaleAddress: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["token", "code"]),
  outboundTokenForResponder: Schema.String,
  proof: Schema.String,
  sessionId: Schema.String,
});

const PairRedeemResponseSchema = Schema.Struct({
  encryptedPayload: Schema.String,
  responderCertFingerprint: Schema.String,
  responderDeviceName: Schema.String,
  responderPeerId: Schema.String,
});

const DecryptedSharePayloadSchema = Schema.Struct({
  deviceName: Schema.String,
  inboundTokenForInitiator: Schema.String,
  lanAddress: Schema.NullOr(Schema.String),
  ownerId: Schema.String,
  ownerMnemonic: Schema.String,
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const DecryptedAckPayloadSchema = Schema.Struct({
  lanAddress: Schema.NullOr(Schema.String),
  outboundTokenForResponder: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const PeerInfoResponseSchema = Schema.Struct({
  deviceName: Schema.String,
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const decodePairProbe = Schema.decodeUnknownSync(PairProbeResponseSchema);
const decodePairInitReq = Schema.decodeUnknownSync(PairInitRequestSchema);
const decodePairInitRes = Schema.decodeUnknownSync(PairInitResponseSchema);
const decodePairStatusRes = Schema.decodeUnknownSync(PairStatusResponseSchema);
const decodePairCompleteReq = Schema.decodeUnknownSync(
  PairCompleteRequestSchema
);
const decodePairRedeemReq = Schema.decodeUnknownSync(PairRedeemRequestSchema);
const decodePairRedeemRes = Schema.decodeUnknownSync(PairRedeemResponseSchema);
const decodeDecryptedShare = Schema.decodeUnknownSync(
  DecryptedSharePayloadSchema
);
const decodeDecryptedAck = Schema.decodeUnknownSync(DecryptedAckPayloadSchema);
const decodePeerInfoRes = Schema.decodeUnknownSync(PeerInfoResponseSchema);

// --- Network & HTTP utilities ---

const firstLanIpv4 = (): string | null => {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (entries === undefined) {
      continue;
    }
    for (const entry of entries) {
      if (
        entry.family === "IPv4" &&
        !entry.internal &&
        !isTailscaleAddress(entry.address) &&
        !entry.address.startsWith("169.254.")
      ) {
        return entry.address;
      }
    }
  }
  return null;
};

const formatHostPort = (host: string, port: number): string => {
  const clean =
    host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `${clean}:${String(port)}`;
};

const parseHostPort = (endpoint: string): { host: string; port: number } => {
  const stripped = endpoint.replace(/^wss?:\/\//u, "").replace(/\/.*$/u, "");
  const url = new URL(`https://${stripped}`);
  const port = url.port === "" ? RELAY_PORT : Math.trunc(Number(url.port));
  return { host: url.hostname, port };
};

const normalizeRelayUrl = (raw: string): string => {
  const url = new URL(raw.trim());
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error("Relay URL must start with ws:// or wss://");
  }
  url.search = "";
  url.hash = "";
  return url.toString();
};

const readJsonBody = async (req: http.IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as ArrayBuffer);
    total += buf.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      req.destroy();
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  return text === "" ? {} : JSON.parse(text);
};

const sendJson = (
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
): void => {
  res.writeHead(statusCode, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const tlsJsonRequest = async (reqArgs: {
  readonly body?: unknown;
  readonly expectedFingerprint?: string;
  readonly headers?: Record<string, string>;
  readonly host: string;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly port: number;
}): Promise<{
  readonly body: unknown;
  readonly peerCertFingerprint: string;
  readonly statusCode: number;
}> => {
  const payload =
    reqArgs.body === undefined
      ? null
      : Buffer.from(JSON.stringify(reqArgs.body), "utf-8");
  const req = https.request({
    headers: {
      ...(payload === null
        ? {}
        : {
            "content-length": String(payload.byteLength),
            "content-type": "application/json",
          }),
      ...reqArgs.headers,
    },
    host: reqArgs.host,
    method: reqArgs.method,
    path: reqArgs.path,
    port: reqArgs.port,
    rejectUnauthorized: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  req.on("timeout", () => {
    req.destroy(new Error("Pairing request timed out"));
  });
  if (payload !== null) {
    req.write(payload);
  }
  req.end();

  const [res] = (await once(req, "response")) as [http.IncomingMessage];
  const tlsSocket = res.socket as TLSSocket;
  const peerCert = tlsSocket.getPeerCertificate(true);
  const peerCertFingerprint =
    peerCert.raw === undefined ? "" : certFingerprintFromDer(peerCert.raw);
  if (
    reqArgs.expectedFingerprint !== undefined &&
    !fingerprintsMatch(peerCertFingerprint, reqArgs.expectedFingerprint)
  ) {
    req.destroy();
    throw new Error("Peer TLS certificate fingerprint mismatch");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of res) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as ArrayBuffer)
    );
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  try {
    const parsed: unknown = text === "" ? {} : JSON.parse(text);
    return {
      body: parsed,
      peerCertFingerprint,
      statusCode: res.statusCode ?? 0,
    };
  } catch {
    return {
      body: text,
      peerCertFingerprint,
      statusCode: res.statusCode ?? 0,
    };
  }
};

const extractBearerToken = (req: http.IncomingMessage): string | null => {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    return token === "" ? null : token;
  }
  const reqUrl = req.url ?? "";
  if (reqUrl.startsWith(TOKEN_PATH_PREFIX)) {
    const rest = reqUrl.slice(TOKEN_PATH_PREFIX.length);
    const slash = rest.indexOf("/");
    const candidate = slash === -1 ? rest.split("?")[0] : rest.slice(0, slash);
    return candidate !== undefined && candidate !== "" ? candidate : null;
  }
  return null;
};

const extractHeaderString = (
  req: http.IncomingMessage,
  name: string
): string | null => {
  const value = req.headers[name.toLowerCase()];
  return typeof value === "string" && value !== "" ? value : null;
};

const respondWsError = (
  socket: Duplex,
  statusCode: number,
  message: string
): void => {
  if (socket.destroyed) {
    return;
  }
  socket.write(`HTTP/1.1 ${String(statusCode)} ${message}\r\n\r\n`);
  socket.destroy();
};

const toWsPayload = (
  data: WebSocket.RawData,
  isBinary: boolean
): Buffer | string => {
  if (!isBinary) {
    return String(data);
  }
  return Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
};

const resolveActiveTransport = (params: {
  readonly connected: boolean;
  readonly hasLiveLan: boolean;
  readonly hasTailscale: boolean;
  readonly runtimeTransport: PeerTransportKind | undefined;
}): PeerTransportKind => {
  if (!params.connected) {
    return "offline";
  }
  if (
    params.runtimeTransport !== undefined &&
    params.runtimeTransport !== "offline"
  ) {
    return params.runtimeTransport;
  }
  if (params.hasLiveLan) {
    return "lan";
  }
  return params.hasTailscale ? "tailscale" : "lan";
};

const pipeWebSockets = (
  downstream: WebSocket,
  upstream: WebSocket,
  onActivity: () => void,
  onClose: () => void
): void => {
  const pendingToUpstream: {
    readonly binary: boolean;
    readonly data: Buffer | string;
  }[] = [];
  let upstreamOpen = upstream.readyState === WebSocket.OPEN;

  const flushPending = (): void => {
    while (
      pendingToUpstream.length > 0 &&
      upstream.readyState === WebSocket.OPEN
    ) {
      const next = pendingToUpstream.shift();
      if (next === undefined) {
        break;
      }
      upstream.send(next.data, { binary: next.binary });
    }
  };

  const closeBoth = (): void => {
    if (
      downstream.readyState === WebSocket.OPEN ||
      downstream.readyState === WebSocket.CONNECTING
    ) {
      downstream.close();
    }
    if (
      upstream.readyState === WebSocket.OPEN ||
      upstream.readyState === WebSocket.CONNECTING
    ) {
      upstream.close();
    }
    onClose();
  };

  upstream.on("open", () => {
    upstreamOpen = true;
    flushPending();
  });

  downstream.on("message", (data, isBinary) => {
    const payload = toWsPayload(data, isBinary);
    if (!upstreamOpen) {
      if (pendingToUpstream.length < 256) {
        pendingToUpstream.push({ binary: isBinary, data: payload });
      }
      return;
    }
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(payload, { binary: isBinary });
      onActivity();
    }
  });

  upstream.on("message", (data, isBinary) => {
    if (downstream.readyState !== WebSocket.OPEN) {
      return;
    }
    const payload = toWsPayload(data, isBinary);
    downstream.send(payload, { binary: isBinary });
    onActivity();
  });

  downstream.on("close", closeBoth);
  upstream.on("close", closeBoth);
  downstream.on("error", closeBoth);
  upstream.on("error", closeBoth);
};

export interface SyncCoordinatorLayerArgs {
  /** Override advertised LAN host (tests pass "127.0.0.1"). */
  readonly advertiseHost?: string;
  /** Override gateway port for tests; defaults to config.ports.relay (49872). */
  readonly gatewayPort?: number;
}

export const makeSyncCoordinatorLive = (
  args: SyncCoordinatorLayerArgs = {}
): Layer.Layer<
  SyncCoordinator,
  never,
  Config | EvoluRelay | Logger | MdnsDiscovery | Tailscale
> =>
  Layer.effect(
    SyncCoordinator,
    Effect.gen(function* SyncCoordinatorEffect() {
      const config = yield* Config;
      const evoluRelay = yield* EvoluRelay;
      const logger = yield* Logger;
      const mdns = yield* MdnsDiscovery;
      const tailscale = yield* Tailscale;

      mkdirSync(config.paths.userDataDir, { recursive: true });
      const loaded = loadOrCreateSyncIdentity(config.paths.syncStatePath);
      let state: PersistedSyncState = loaded.state;
      const ownFingerprint = loaded.fingerprint;

      const requestedGatewayPort = args.gatewayPort ?? config.ports.relay;
      let actualGatewayPort = requestedGatewayPort;
      let bridgePort = 0;

      let activeSession: ActivePairingSession | null = null;
      const incomingRequests = new Map<string, IncomingPairingRequest>();
      const outboundPairing = new Map<string, OutboundPairingState>();
      const peerRuntime = new Map<string, LivePeerRuntime>();
      const inboundSocketsByPeer = new Map<string, Set<WebSocket>>();
      let eventSink: SyncCoordinatorEvents = {};
      let lastDesiredKey = "";

      const getOrCreateRuntime = (peerId: string): LivePeerRuntime => {
        const existing = peerRuntime.get(peerId);
        if (existing !== undefined) {
          return existing;
        }
        const created: LivePeerRuntime = {
          activeTransport: "offline",
          connected: false,
          lastError: null,
          sockets: new Set(),
        };
        peerRuntime.set(peerId, created);
        return created;
      };

      const persistState = (next: PersistedSyncState): void => {
        state = next;
        writeSyncState(config.paths.syncStatePath, state);
      };

      const ownLanEndpoint = (): string | null => {
        if (!state.settings.mdnsEnabled || actualGatewayPort <= 0) {
          return null;
        }
        const ip = args.advertiseHost ?? firstLanIpv4();
        return ip === null ? null : formatHostPort(ip, actualGatewayPort);
      };

      const ownTailscaleEndpoint = (): string | null => {
        if (!state.settings.tailscaleEnabled || actualGatewayPort <= 0) {
          return null;
        }
        const ts = tailscale.getStatus();
        if (!ts.running) {
          return null;
        }
        const host = ts.dnsName ?? ts.tailscaleIp;
        return host === null ? null : formatHostPort(host, actualGatewayPort);
      };

      const pruneExpired = (): void => {
        const now = Date.now();
        if (activeSession !== null && now >= activeSession.expiresAtMs) {
          activeSession = null;
        }
        for (const [id, req] of incomingRequests.entries()) {
          if (now >= req.expiresAtMs) {
            incomingRequests.delete(id);
          }
        }
      };

      const liveLanByPeerId = (): Map<string, DiscoveredLanPeer> => {
        const map = new Map<string, DiscoveredLanPeer>();
        if (!state.settings.mdnsEnabled) {
          return map;
        }
        for (const peer of mdns.getNearbyPeers()) {
          map.set(peer.peerId, peer);
        }
        return map;
      };

      const candidateEndpointsForPeer = (
        peer: PairedPeerRecord
      ): {
        readonly endpoint: string;
        readonly kind: "lan" | "tailscale";
      }[] => {
        const candidates: {
          readonly endpoint: string;
          readonly kind: "lan" | "tailscale";
        }[] = [];
        if (state.settings.mdnsEnabled) {
          const live = liveLanByPeerId().get(peer.peerId);
          if (live !== undefined) {
            candidates.push({
              endpoint: formatHostPort(live.host, live.port),
              kind: "lan",
            });
          } else if (peer.lanAddress !== null) {
            candidates.push({ endpoint: peer.lanAddress, kind: "lan" });
          }
        }
        if (state.settings.tailscaleEnabled && peer.tailscaleAddress !== null) {
          candidates.push({
            endpoint: peer.tailscaleAddress,
            kind: "tailscale",
          });
        }
        return candidates;
      };

      const buildSnapshot = (): SyncSnapshot => {
        pruneExpired();
        const lanPeers = liveLanByPeerId();
        const pairedById = new Map(
          state.pairedPeers.map((peer) => [peer.peerId, peer])
        );
        const localRelayUrl =
          evoluRelay.port > 0
            ? `ws://127.0.0.1:${String(evoluRelay.port)}/`
            : "";

        const desiredRelayUrls: string[] = [];
        if (localRelayUrl !== "") {
          desiredRelayUrls.push(localRelayUrl);
        }
        if (bridgePort > 0) {
          for (const peer of state.pairedPeers) {
            if (candidateEndpointsForPeer(peer).length > 0) {
              desiredRelayUrls.push(
                `ws://127.0.0.1:${String(bridgePort)}${PEER_PATH_PREFIX}${peer.peerId}/`
              );
            }
          }
        }
        for (const relay of state.customRelays) {
          desiredRelayUrls.push(relay.url);
        }

        const pairedPeers: PairedPeerView[] = state.pairedPeers.map((peer) => {
          const rt = peerRuntime.get(peer.peerId);
          const liveLan = lanPeers.get(peer.peerId);
          const lanAddress =
            liveLan === undefined
              ? peer.lanAddress
              : formatHostPort(liveLan.host, liveLan.port);
          const inboundActive =
            (inboundSocketsByPeer.get(peer.peerId)?.size ?? 0) > 0;
          const connected = (rt?.connected ?? false) || inboundActive;
          const activeTransport = resolveActiveTransport({
            connected,
            hasLiveLan: liveLan !== undefined,
            hasTailscale: peer.tailscaleAddress !== null,
            runtimeTransport: rt?.activeTransport,
          });
          return {
            activeTransport,
            connected,
            deviceName: liveLan?.deviceName ?? peer.deviceName,
            lanAddress,
            lastError: rt?.lastError ?? null,
            lastSyncedAt: peer.lastSyncedAt,
            pairedAt: peer.pairedAt,
            peerId: peer.peerId,
            tailscaleAddress: peer.tailscaleAddress,
          };
        });

        const nearbyPeers: NearbyPeerView[] = [...lanPeers.values()]
          .filter((peer) => !pairedById.has(peer.peerId))
          .map((peer) => {
            const pending = outboundPairing.get(peer.peerId);
            return {
              deviceName: peer.deviceName,
              error: pending?.error ?? null,
              host: peer.host,
              lastSeenAt: peer.lastSeenAt,
              pairingStatus: pending?.pairingStatus ?? "idle",
              peerId: peer.peerId,
              port: peer.port,
              sasCode: pending?.sasCode ?? null,
            };
          });

        const incomingViews: IncomingPairingRequestView[] = [
          ...incomingRequests.values(),
        ]
          .filter((req) => req.status === "pending")
          .map((req) => ({
            deviceName: req.deviceName,
            expiresAt: new Date(req.expiresAtMs).toISOString(),
            peerId: req.peerId,
            remoteAddress: req.remoteAddress,
            requestId: req.requestId,
            sasCode: req.sasCode,
          }));

        return {
          activePairingSession:
            activeSession === null
              ? null
              : {
                  code: activeSession.code,
                  expiresAt: new Date(activeSession.expiresAtMs).toISOString(),
                  pairingLink: activeSession.pairingLink,
                },
          bridgePort,
          customRelays: state.customRelays,
          desiredRelayUrls,
          deviceName: config.deviceName,
          fingerprint: ownFingerprint,
          incomingRequests: incomingViews,
          localRelayUrl,
          mdnsActive: mdns.isActive(),
          mdnsEnabled: state.settings.mdnsEnabled,
          mdnsError: mdns.lastError(),
          nearbyPeers,
          pairedPeers,
          peerId: state.peerId,
          relayPort: actualGatewayPort,
          tailscale: tailscale.getStatus(),
          tailscaleEnabled: state.settings.tailscaleEnabled,
        };
      };

      const emitSnapshot = (): void => {
        const snapshot = buildSnapshot();
        lastDesiredKey = snapshot.desiredRelayUrls.join("|");
        eventSink.onSnapshot?.(snapshot);
      };

      const upsertPairedPeer = (record: PairedPeerRecord): void => {
        const filtered = state.pairedPeers.filter(
          (peer) => peer.peerId !== record.peerId
        );
        persistState({
          ...state,
          pairedPeers: [...filtered, record],
        });
        emitSnapshot();
      };

      const touchPeerSynced = (peerId: string): void => {
        const now = new Date().toISOString();
        const existing = state.pairedPeers.find((p) => p.peerId === peerId);
        if (existing === undefined) {
          return;
        }
        // Throttle disk writes to at most once every 5s per peer.
        if (
          existing.lastSyncedAt !== null &&
          Date.now() - Date.parse(existing.lastSyncedAt) < 5000
        ) {
          return;
        }
        persistState({
          ...state,
          pairedPeers: state.pairedPeers.map((peer) =>
            peer.peerId === peerId ? { ...peer, lastSyncedAt: now } : peer
          ),
        });
        emitSnapshot();
      };

      const closePeerSockets = (
        peerId: string,
        transportFilter?: "lan" | "tailscale"
      ): void => {
        const rt = peerRuntime.get(peerId);
        if (
          rt !== undefined &&
          (transportFilter === undefined ||
            rt.activeTransport === transportFilter)
        ) {
          for (const socket of rt.sockets) {
            socket.close();
          }
          rt.sockets.clear();
          rt.connected = false;
          rt.activeTransport = "offline";
        }
        const inbound = inboundSocketsByPeer.get(peerId);
        if (inbound !== undefined && transportFilter === undefined) {
          for (const socket of inbound) {
            socket.close();
          }
          inbound.clear();
        }
      };

      const isRemoteAllowedByPolicy = (
        remoteAddress: string | undefined
      ): boolean => {
        if (isLoopbackAddress(remoteAddress)) {
          return true;
        }
        if (isTailscaleAddress(remoteAddress)) {
          return state.settings.tailscaleEnabled;
        }
        return state.settings.mdnsEnabled;
      };

      const findPeerByInboundToken = (
        presentedToken: string
      ): PairedPeerRecord | null => {
        for (const peer of state.pairedPeers) {
          if (tokensEqual(peer.inboundToken, presentedToken)) {
            return peer;
          }
        }
        return null;
      };

      // --- Gateway HTTPS/WSS server (:49872) ---

      const gatewayServer = https.createServer({
        cert: state.certPem,
        key: state.keyPem,
      });

      const gatewayWss = new WebSocketServer({
        maxPayload: MAX_WS_FRAME_BYTES,
        noServer: true,
      });

      const handlePairProbe = (res: http.ServerResponse): void => {
        pruneExpired();
        sendJson(res, HTTP_OK, {
          deviceName: config.deviceName,
          hasActiveSession: activeSession !== null,
          peerId: state.peerId,
          responderPubB64:
            activeSession === null
              ? null
              : activeSession.responderKeys.publicKeyB64,
          sessionId: activeSession === null ? null : activeSession.sessionId,
        });
      };

      const handlePairInit = async (
        req: http.IncomingMessage,
        res: http.ServerResponse
      ): Promise<void> => {
        try {
          const body = decodePairInitReq(await readJsonBody(req));
          if (body.peerId === state.peerId) {
            sendJson(res, HTTP_BAD_REQUEST, { error: "Cannot pair with self" });
            return;
          }
          const responderKeys = generateEphemeralX25519();
          const initiatorFp = normalizeFingerprint(body.certFingerprint);
          const transcript = {
            initiatorCertFingerprint: initiatorFp,
            initiatorPeerId: body.peerId,
            initiatorPubB64: body.initiatorPubB64,
            responderCertFingerprint: ownFingerprint,
            responderPeerId: state.peerId,
            responderPubB64: responderKeys.publicKeyB64,
          };
          const derived = derivePairingKeys({
            peerPublicKeyB64: body.initiatorPubB64,
            privateKey: responderKeys.privateKey,
            transcript,
          });
          const requestId = generateSecretToken(16);
          const pollSecret = generateSecretToken(24);
          const remoteAddress = req.socket.remoteAddress ?? "unknown";

          incomingRequests.set(requestId, {
            deviceName: body.deviceName,
            encryptedPayload: null,
            expiresAtMs: Date.now() + INCOMING_REQUEST_TTL_MS,
            initiatorCertFingerprint: initiatorFp,
            initiatorLanAddress: body.lanAddress,
            initiatorTailscaleAddress: body.tailscaleAddress,
            peerId: body.peerId,
            pollSecret,
            remoteAddress,
            requestId,
            sasCode: derived.sasCode,
            status: "pending",
            tunnelKey: derived.tunnelKey,
          });
          emitSnapshot();

          sendJson(res, HTTP_OK, {
            pollSecret,
            requestId,
            responderCertFingerprint: ownFingerprint,
            responderDeviceName: config.deviceName,
            responderPeerId: state.peerId,
            responderPubB64: responderKeys.publicKeyB64,
            sasCode: derived.sasCode,
          });
        } catch {
          sendJson(res, HTTP_BAD_REQUEST, { error: "Malformed pair init" });
        }
      };

      const handlePairStatus = (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        requestId: string
      ): void => {
        pruneExpired();
        const pending = incomingRequests.get(requestId);
        if (pending === undefined) {
          sendJson(res, HTTP_OK, {
            encryptedPayload: null,
            status: "expired",
          });
          return;
        }
        const pollSecret = extractHeaderString(req, "x-pair-poll-secret");
        if (
          pollSecret === null ||
          !tokensEqual(pending.pollSecret, pollSecret)
        ) {
          sendJson(res, HTTP_UNAUTHORIZED, { error: "Unauthorized" });
          return;
        }
        sendJson(res, HTTP_OK, {
          encryptedPayload: pending.encryptedPayload,
          status: pending.status,
        });
      };

      const handlePairComplete = async (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        requestId: string
      ): Promise<void> => {
        const pending = incomingRequests.get(requestId);
        if (pending === undefined || pending.status !== "approved") {
          sendJson(res, HTTP_NOT_FOUND, {
            error: "Pairing session not approved",
          });
          return;
        }
        const pollSecret = extractHeaderString(req, "x-pair-poll-secret");
        if (
          pollSecret === null ||
          !tokensEqual(pending.pollSecret, pollSecret)
        ) {
          sendJson(res, HTTP_UNAUTHORIZED, { error: "Unauthorized" });
          return;
        }
        try {
          const body = decodePairCompleteReq(await readJsonBody(req));
          const ack = decryptPairingPayload(
            pending.tunnelKey,
            body.encryptedAck,
            decodeDecryptedAck
          );
          const existing = state.pairedPeers.find(
            (p) => p.peerId === pending.peerId
          );
          if (existing === undefined) {
            sendJson(res, HTTP_NOT_FOUND, {
              error: "Missing peer reservation",
            });
            return;
          }
          upsertPairedPeer({
            ...existing,
            lanAddress: ack.lanAddress ?? existing.lanAddress,
            outboundToken: ack.outboundTokenForResponder,
            tailscaleAddress: ack.tailscaleAddress ?? existing.tailscaleAddress,
          });
          incomingRequests.delete(requestId);
          emitSnapshot();
          sendJson(res, HTTP_OK, { ok: true });
        } catch {
          sendJson(res, HTTP_BAD_REQUEST, {
            error: "Invalid pairing completion",
          });
        }
      };

      const handlePairRedeem = async (
        req: http.IncomingMessage,
        res: http.ServerResponse
      ): Promise<void> => {
        pruneExpired();
        if (activeSession === null) {
          sendJson(res, HTTP_NOT_FOUND, { error: "No active pairing session" });
          return;
        }
        const currentSession = activeSession;
        if (currentSession.failedAttempts >= PAIRING_MAX_CODE_ATTEMPTS) {
          activeSession = null;
          emitSnapshot();
          sendJson(res, HTTP_TOO_MANY_REQUESTS, {
            error: "Too many failed pairing attempts",
          });
          return;
        }

        try {
          const body = decodePairRedeemReq(await readJsonBody(req));
          if (body.sessionId !== currentSession.sessionId) {
            sendJson(res, HTTP_NOT_FOUND, { error: "Session ID mismatch" });
            return;
          }
          const initiatorFp = normalizeFingerprint(
            body.initiatorCertFingerprint
          );
          const transcript = {
            initiatorCertFingerprint: initiatorFp,
            initiatorPeerId: body.initiatorPeerId,
            initiatorPubB64: body.initiatorPubB64,
            responderCertFingerprint: ownFingerprint,
            responderPeerId: state.peerId,
            responderPubB64: currentSession.responderKeys.publicKeyB64,
          };
          const expectedSecret =
            body.kind === "token"
              ? currentSession.sessionToken
              : currentSession.digits;
          const derived = derivePairingKeys({
            peerPublicKeyB64: body.initiatorPubB64,
            privateKey: currentSession.responderKeys.privateKey,
            psk: expectedSecret,
            transcript,
          });
          const valid = verifyPairingProof({
            expectedSecret,
            presentedProof: body.proof,
            sharedSecret: derived.sharedSecret,
            transcript,
          });
          if (!valid) {
            currentSession.failedAttempts += 1;
            if (currentSession.failedAttempts >= PAIRING_MAX_CODE_ATTEMPTS) {
              activeSession = null;
              emitSnapshot();
            }
            sendJson(res, HTTP_UNAUTHORIZED, {
              error: "Invalid pairing code or token",
            });
            return;
          }

          const inboundTokenForInitiator = generateSecretToken(32);
          upsertPairedPeer({
            certFingerprint: initiatorFp,
            deviceName: body.initiatorDeviceName,
            inboundToken: inboundTokenForInitiator,
            lanAddress: body.initiatorLanAddress,
            lastSyncedAt: null,
            outboundToken: body.outboundTokenForResponder,
            pairedAt: new Date().toISOString(),
            peerId: body.initiatorPeerId,
            tailscaleAddress: body.initiatorTailscaleAddress,
          });

          const encryptedPayload = encryptPairingPayload(derived.tunnelKey, {
            deviceName: config.deviceName,
            inboundTokenForInitiator,
            lanAddress: ownLanEndpoint(),
            ownerId: currentSession.ownerId,
            ownerMnemonic: currentSession.ownerMnemonic,
            peerId: state.peerId,
            tailscaleAddress: ownTailscaleEndpoint(),
          });

          // One-time use per pairing session.
          activeSession = null;
          emitSnapshot();

          sendJson(res, HTTP_OK, {
            encryptedPayload,
            responderCertFingerprint: ownFingerprint,
            responderDeviceName: config.deviceName,
            responderPeerId: state.peerId,
          });
        } catch {
          sendJson(res, HTTP_BAD_REQUEST, {
            error: "Malformed redeem request",
          });
        }
      };

      gatewayServer.on("request", (req, res) => {
        if (!isRemoteAllowedByPolicy(req.socket.remoteAddress)) {
          sendJson(res, HTTP_FORBIDDEN, { error: "Transport disabled" });
          return;
        }
        const reqPath = (req.url ?? "/").split("?")[0] ?? "/";
        if (reqPath === "/health" && req.method === "GET") {
          sendJson(res, HTTP_OK, { ok: true, service: "bookmark-sync" });
          return;
        }
        if (reqPath === "/peer/info" && req.method === "GET") {
          const token = extractBearerToken(req);
          if (token === null || findPeerByInboundToken(token) === null) {
            sendJson(res, HTTP_UNAUTHORIZED, { error: "Unauthorized" });
            return;
          }
          sendJson(res, HTTP_OK, {
            deviceName: config.deviceName,
            peerId: state.peerId,
            tailscaleAddress: ownTailscaleEndpoint(),
          });
          return;
        }
        if (reqPath === "/pair/probe" && req.method === "GET") {
          handlePairProbe(res);
          return;
        }
        if (reqPath === "/pair/init" && req.method === "POST") {
          void handlePairInit(req, res);
          return;
        }
        if (reqPath.startsWith("/pair/status/") && req.method === "GET") {
          handlePairStatus(req, res, reqPath.slice("/pair/status/".length));
          return;
        }
        if (reqPath.startsWith("/pair/complete/") && req.method === "POST") {
          void handlePairComplete(
            req,
            res,
            reqPath.slice("/pair/complete/".length)
          );
          return;
        }
        if (reqPath === "/pair/redeem" && req.method === "POST") {
          void handlePairRedeem(req, res);
          return;
        }
        sendJson(res, HTTP_NOT_FOUND, { error: "Not found" });
      });

      gatewayServer.on("upgrade", (req, socket, head) => {
        if (!isRemoteAllowedByPolicy(req.socket.remoteAddress)) {
          respondWsError(socket, HTTP_FORBIDDEN, "Forbidden");
          return;
        }
        const token = extractBearerToken(req);
        if (token === null) {
          respondWsError(socket, HTTP_UNAUTHORIZED, "Unauthorized");
          return;
        }
        const peer = findPeerByInboundToken(token);
        if (peer === null) {
          respondWsError(socket, HTTP_UNAUTHORIZED, "Unauthorized");
          return;
        }
        const ownerId =
          req.url === undefined
            ? null
            : parseOwnerIdFromOwnerWebSocketTransportUrl(req.url);
        if (ownerId === null) {
          respondWsError(socket, HTTP_BAD_REQUEST, "Bad Request");
          return;
        }
        if (!evoluRelay.hasOwner(ownerId) || evoluRelay.port <= 0) {
          respondWsError(socket, HTTP_UNAUTHORIZED, "Unauthorized");
          return;
        }

        gatewayWss.handleUpgrade(req, socket, head, (downstream) => {
          let set = inboundSocketsByPeer.get(peer.peerId);
          if (set === undefined) {
            set = new Set();
            inboundSocketsByPeer.set(peer.peerId, set);
          }
          set.add(downstream);
          emitSnapshot();

          const upstream = new WebSocket(
            `ws://127.0.0.1:${String(evoluRelay.port)}/?ownerId=${ownerId}`
          );
          pipeWebSockets(
            downstream,
            upstream,
            () => {
              touchPeerSynced(peer.peerId);
            },
            () => {
              inboundSocketsByPeer.get(peer.peerId)?.delete(downstream);
              emitSnapshot();
            }
          );
        });
      });

      // --- Local Loopback Peer Bridge (127.0.0.1:0) ---

      const bridgeServer = http.createServer((_req, res) => {
        res.writeHead(426, { connection: "Upgrade", upgrade: "websocket" });
        res.end();
      });

      const bridgeWss = new WebSocketServer({
        maxPayload: MAX_WS_FRAME_BYTES,
        noServer: true,
      });

      const dialPeerUpstream = (
        peer: PairedPeerRecord,
        ownerId: string,
        endpoints: readonly {
          readonly endpoint: string;
          readonly kind: "lan" | "tailscale";
        }[],
        index: number,
        onConnected: (ws: WebSocket, kind: "lan" | "tailscale") => void,
        onAllFailed: (reason: string) => void
      ): void => {
        const candidate = endpoints[index];
        if (candidate === undefined) {
          onAllFailed("Peer unreachable");
          return;
        }
        let settled = false;
        const upstream = new WebSocket(
          `wss://${candidate.endpoint}/?ownerId=${ownerId}`,
          {
            headers: {
              authorization: `Bearer ${peer.outboundToken}`,
            },
            rejectUnauthorized: false,
          }
        );

        const failAndAdvance = (_reason: string): void => {
          if (settled) {
            return;
          }
          settled = true;
          upstream.terminate();
          dialPeerUpstream(
            peer,
            ownerId,
            endpoints,
            index + 1,
            onConnected,
            onAllFailed
          );
        };

        upstream.on("upgrade", (res) => {
          const tlsSocket = res.socket as TLSSocket;
          const peerCert = tlsSocket.getPeerCertificate(true);
          const actualFp =
            peerCert.raw === undefined
              ? ""
              : certFingerprintFromDer(peerCert.raw);
          if (!fingerprintsMatch(actualFp, peer.certFingerprint)) {
            failAndAdvance("Certificate fingerprint mismatch");
          }
        });

        upstream.on("open", () => {
          if (settled) {
            return;
          }
          settled = true;
          onConnected(upstream, candidate.kind);
        });

        upstream.on("error", (err) => {
          failAndAdvance(err.message);
        });
        upstream.on("close", () => {
          failAndAdvance("Connection closed before open");
        });
      };

      bridgeServer.on("upgrade", (req, socket, head) => {
        const reqUrl = req.url ?? "";
        if (!reqUrl.startsWith(PEER_PATH_PREFIX)) {
          respondWsError(socket, HTTP_NOT_FOUND, "Not Found");
          return;
        }
        const rest = reqUrl.slice(PEER_PATH_PREFIX.length);
        const slash = rest.indexOf("/");
        const peerId = slash === -1 ? rest.split("?")[0] : rest.slice(0, slash);
        const ownerId = parseOwnerIdFromOwnerWebSocketTransportUrl(reqUrl);
        if (peerId === undefined || peerId === "" || ownerId === null) {
          respondWsError(socket, HTTP_BAD_REQUEST, "Bad Request");
          return;
        }
        const peer = state.pairedPeers.find((p) => p.peerId === peerId);
        if (peer === undefined) {
          respondWsError(socket, HTTP_NOT_FOUND, "Unknown Peer");
          return;
        }
        const endpoints = candidateEndpointsForPeer(peer);
        if (endpoints.length === 0) {
          respondWsError(socket, HTTP_NOT_FOUND, "No Reachable Endpoint");
          return;
        }

        let clientClosedEarly = false;
        const onEarlyClose = (): void => {
          clientClosedEarly = true;
        };
        socket.once("close", onEarlyClose);
        socket.once("error", onEarlyClose);

        const rt = getOrCreateRuntime(peer.peerId);
        dialPeerUpstream(
          peer,
          ownerId,
          endpoints,
          0,
          (upstream, kind) => {
            socket.off("close", onEarlyClose);
            socket.off("error", onEarlyClose);
            if (clientClosedEarly || socket.destroyed) {
              upstream.close();
              return;
            }
            bridgeWss.handleUpgrade(req, socket, head, (downstream) => {
              rt.sockets.add(downstream);
              rt.connected = true;
              rt.activeTransport = kind;
              rt.lastError = null;
              emitSnapshot();

              // Opportunistically refresh peer's Tailscale / device name.
              const ep = parseHostPort(
                endpoints.find((e) => e.kind === kind)?.endpoint ?? ""
              );
              if (ep.host !== "") {
                void (async () => {
                  try {
                    const infoRes = await tlsJsonRequest({
                      expectedFingerprint: peer.certFingerprint,
                      headers: {
                        authorization: `Bearer ${peer.outboundToken}`,
                      },
                      host: ep.host,
                      method: "GET",
                      path: "/peer/info",
                      port: ep.port,
                    });
                    if (infoRes.statusCode === HTTP_OK) {
                      const info = decodePeerInfoRes(infoRes.body);
                      if (
                        info.tailscaleAddress !== peer.tailscaleAddress ||
                        info.deviceName !== peer.deviceName
                      ) {
                        upsertPairedPeer({
                          ...peer,
                          deviceName: info.deviceName,
                          tailscaleAddress:
                            info.tailscaleAddress ?? peer.tailscaleAddress,
                        });
                      }
                    }
                  } catch {
                    // Best-effort metadata refresh.
                  }
                })();
              }

              pipeWebSockets(
                downstream,
                upstream,
                () => {
                  touchPeerSynced(peer.peerId);
                },
                () => {
                  rt.sockets.delete(downstream);
                  if (rt.sockets.size === 0) {
                    rt.connected = false;
                    rt.activeTransport = "offline";
                  }
                  emitSnapshot();
                }
              );
            });
          },
          (reason) => {
            socket.off("close", onEarlyClose);
            socket.off("error", onEarlyClose);
            rt.connected = false;
            rt.activeTransport = "offline";
            rt.lastError = reason;
            respondWsError(socket, 502, "Peer Unavailable");
            emitSnapshot();
          }
        );
      });

      // --- Start servers, mDNS, and Tailscale polling ---

      yield* Effect.promise(async () => {
        try {
          gatewayServer.listen(requestedGatewayPort);
          await once(gatewayServer, "listening");
        } catch (error) {
          const { code } = error as NodeJS.ErrnoException;
          if (code === "EADDRINUSE" && requestedGatewayPort !== 0) {
            logger.warn(
              `sync gateway port ${String(requestedGatewayPort)} in use; falling back to ephemeral port`
            );
            gatewayServer.listen(0);
            await once(gatewayServer, "listening");
          } else {
            throw error;
          }
        }
        const addr = gatewayServer.address() as AddressInfo | null;
        if (addr !== null) {
          actualGatewayPort = addr.port;
        }

        bridgeServer.listen(0, "127.0.0.1");
        await once(bridgeServer, "listening");
        const bridgeAddr = bridgeServer.address() as AddressInfo | null;
        if (bridgeAddr !== null) {
          bridgePort = bridgeAddr.port;
        }
      });

      logger.info(
        `sync peer gateway listening on wss://*:${String(actualGatewayPort)} (bridge 127.0.0.1:${String(bridgePort)})`
      );

      yield* tailscale.refresh();
      yield* mdns.setEnabled(state.settings.mdnsEnabled, {
        deviceName: config.deviceName,
        peerId: state.peerId,
        port: actualGatewayPort,
      });

      const unsubscribeMdns = mdns.subscribe((discovered) => {
        // Update stored LAN address for paired peers when seen on Wi-Fi.
        let changed = false;
        const updatedPeers = state.pairedPeers.map((peer) => {
          const match = discovered.find((d) => d.peerId === peer.peerId);
          if (match === undefined) {
            return peer;
          }
          const nextLan = formatHostPort(match.host, match.port);
          if (
            nextLan !== peer.lanAddress ||
            match.deviceName !== peer.deviceName
          ) {
            changed = true;
            return {
              ...peer,
              deviceName: match.deviceName,
              lanAddress: nextLan,
            };
          }
          return peer;
        });
        if (changed) {
          persistState({ ...state, pairedPeers: updatedPeers });
        }
        emitSnapshot();
      });

      // Background refresher for Tailscale + loopback relay readiness.
      const pollFiber = yield* Effect.forkScoped(
        Effect.gen(function* pollLoop() {
          while (true) {
            yield* Effect.sleep("1 second");
            const snapshot = buildSnapshot();
            const key = snapshot.desiredRelayUrls.join("|");
            if (key !== lastDesiredKey) {
              lastDesiredKey = key;
              eventSink.onSnapshot?.(snapshot);
            }
            yield* Effect.sleep(Duration.millis(TAILSCALE_REFRESH_INTERVAL_MS));
            yield* tailscale.refresh();
            emitSnapshot();
          }
        })
      );

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* shutdownSync() {
          unsubscribeMdns();
          yield* Fiber.interrupt(pollFiber);
          for (const peer of state.pairedPeers) {
            closePeerSockets(peer.peerId);
          }
          yield* Effect.promise(async () => {
            await promisify((done: () => void) => {
              bridgeWss.close(done);
            })();
            bridgeServer.closeAllConnections();
            await promisify((done: () => void) => {
              bridgeServer.close(done);
            })();
            await promisify((done: () => void) => {
              gatewayWss.close(done);
            })();
            gatewayServer.closeAllConnections();
            await promisify((done: () => void) => {
              gatewayServer.close(done);
            })();
          });
        })
      );

      // --- Pairing flows ---

      const redeemAgainstEndpoint = async (redeemArgs: {
        readonly expectedFingerprint?: string;
        readonly host: string;
        readonly kind: "token" | "code";
        readonly port: number;
        readonly secret: string;
        readonly sessionId: string;
        readonly responderPubB64?: string;
      }): Promise<JoinLibraryResult> => {
        let targetSessionId = redeemArgs.sessionId;
        let { responderPubB64 } = redeemArgs;
        let peerCertFingerprint = redeemArgs.expectedFingerprint;

        if (responderPubB64 === undefined || targetSessionId === "") {
          const probe = await tlsJsonRequest({
            expectedFingerprint: redeemArgs.expectedFingerprint,
            host: redeemArgs.host,
            method: "GET",
            path: "/pair/probe",
            port: redeemArgs.port,
          });
          ({ peerCertFingerprint } = probe);
          const parsedProbe = decodePairProbe(probe.body);
          if (
            !parsedProbe.hasActiveSession ||
            parsedProbe.sessionId === null ||
            parsedProbe.responderPubB64 === null
          ) {
            throw new Error("Peer has no active pairing session");
          }
          targetSessionId = parsedProbe.sessionId;
          ({ responderPubB64 } = parsedProbe);
        }

        const probeResponse = await tlsJsonRequest({
          expectedFingerprint: peerCertFingerprint,
          host: redeemArgs.host,
          method: "GET",
          path: "/pair/probe",
          port: redeemArgs.port,
        });
        const probePeer = decodePairProbe(probeResponse.body);
        if (!probePeer.hasActiveSession || probePeer.responderPubB64 === null) {
          throw new Error("Pairing session expired");
        }
        const effectivePubB64 = responderPubB64 ?? probePeer.responderPubB64;
        const effectiveFp = peerCertFingerprint ?? ownFingerprint;

        const initiatorKeys = generateEphemeralX25519();
        const transcript = {
          initiatorCertFingerprint: ownFingerprint,
          initiatorPeerId: state.peerId,
          initiatorPubB64: initiatorKeys.publicKeyB64,
          responderCertFingerprint: effectiveFp,
          responderPeerId: probePeer.peerId,
          responderPubB64: effectivePubB64,
        };
        const derived = derivePairingKeys({
          peerPublicKeyB64: effectivePubB64,
          privateKey: initiatorKeys.privateKey,
          psk: redeemArgs.secret,
          transcript,
        });
        const proof = computePairingProof({
          secret: redeemArgs.secret,
          sharedSecret: derived.sharedSecret,
          transcript,
        });
        const outboundTokenForResponder = generateSecretToken(32);

        const redeemRes = await tlsJsonRequest({
          body: {
            initiatorCertFingerprint: ownFingerprint,
            initiatorDeviceName: config.deviceName,
            initiatorLanAddress: ownLanEndpoint(),
            initiatorPeerId: state.peerId,
            initiatorPubB64: initiatorKeys.publicKeyB64,
            initiatorTailscaleAddress: ownTailscaleEndpoint(),
            kind: redeemArgs.kind,
            outboundTokenForResponder,
            proof,
            sessionId: targetSessionId,
          },
          expectedFingerprint: effectiveFp,
          host: redeemArgs.host,
          method: "POST",
          path: "/pair/redeem",
          port: redeemArgs.port,
        });

        if (redeemRes.statusCode !== HTTP_OK) {
          throw new Error(
            redeemRes.statusCode === HTTP_UNAUTHORIZED
              ? "Invalid pairing code"
              : `Pairing failed (${String(redeemRes.statusCode)})`
          );
        }

        const redeemed = decodePairRedeemRes(redeemRes.body);
        const share = decryptPairingPayload(
          derived.tunnelKey,
          redeemed.encryptedPayload,
          decodeDecryptedShare
        );

        upsertPairedPeer({
          certFingerprint: normalizeFingerprint(
            redeemed.responderCertFingerprint
          ),
          deviceName: share.deviceName,
          inboundToken: outboundTokenForResponder,
          lanAddress:
            share.lanAddress ??
            formatHostPort(redeemArgs.host, redeemArgs.port),
          lastSyncedAt: null,
          outboundToken: share.inboundTokenForInitiator,
          pairedAt: new Date().toISOString(),
          peerId: share.peerId,
          tailscaleAddress: share.tailscaleAddress,
        });

        return {
          deviceName: share.deviceName,
          kind: "paired",
          ownerId: share.ownerId,
          ownerMnemonic: share.ownerMnemonic,
          peerId: share.peerId,
        };
      };

      const redeemFromLink = async (
        payload: PairingLinkPayload
      ): Promise<JoinLibraryResult> => {
        try {
          return await Promise.any(
            payload.endpoints.map(async (ep) => {
              const { host, port } = parseHostPort(ep);
              return await redeemAgainstEndpoint({
                expectedFingerprint: payload.certFingerprint,
                host,
                kind: "token",
                port,
                secret: payload.token,
                sessionId: payload.sessionId,
              });
            })
          );
        } catch (error) {
          if (error instanceof AggregateError && error.errors.length > 0) {
            const [firstErr] = error.errors;
            throw firstErr instanceof Error
              ? firstErr
              : new Error(String(firstErr));
          }
          throw error instanceof Error ? error : new Error(String(error));
        }
      };

      const redeemFromCode = async (
        digits: string
      ): Promise<JoinLibraryResult> => {
        const candidates: { readonly host: string; readonly port: number }[] =
          [];
        for (const lanPeer of mdns.getNearbyPeers()) {
          candidates.push({ host: lanPeer.host, port: lanPeer.port });
        }
        if (state.settings.tailscaleEnabled) {
          for (const tsPeer of tailscale.getStatus().peers) {
            if (tsPeer.online) {
              candidates.push({
                host: tsPeer.tailscaleIp ?? tsPeer.dnsName,
                port: RELAY_PORT,
              });
            }
          }
        }
        if (candidates.length === 0) {
          throw new Error(
            "No nearby devices found on Wi-Fi or Tailscale. Try pasting the full pairing link instead."
          );
        }
        let sawActiveSession = false;
        for (const candidate of candidates) {
          try {
            // oxlint-disable-next-line no-await-in-loop -- probe candidates sequentially
            const probe = await tlsJsonRequest({
              host: candidate.host,
              method: "GET",
              path: "/pair/probe",
              port: candidate.port,
            });
            const parsed = decodePairProbe(probe.body);
            if (!parsed.hasActiveSession || parsed.sessionId === null) {
              continue;
            }
            sawActiveSession = true;
            // oxlint-disable-next-line no-await-in-loop -- redeem against active session
            return await redeemAgainstEndpoint({
              expectedFingerprint: probe.peerCertFingerprint,
              host: candidate.host,
              kind: "code",
              port: candidate.port,
              responderPubB64: parsed.responderPubB64 ?? undefined,
              secret: digits,
              sessionId: parsed.sessionId,
            });
          } catch {
            // Try next candidate.
          }
        }
        throw new Error(
          sawActiveSession
            ? "Pairing code did not match any nearby device."
            : "No nearby device has an open pairing code right now."
        );
      };

      const initiateInteractivePairing = async (pairArgs: {
        readonly host: string;
        readonly peerIdHint?: string;
        readonly port: number;
      }): Promise<InitiateNearbyPairingResult> => {
        const initiatorKeys = generateEphemeralX25519();
        const initRes = await tlsJsonRequest({
          body: {
            certFingerprint: ownFingerprint,
            deviceName: config.deviceName,
            initiatorPubB64: initiatorKeys.publicKeyB64,
            lanAddress: ownLanEndpoint(),
            peerId: state.peerId,
            tailscaleAddress: ownTailscaleEndpoint(),
          },
          host: pairArgs.host,
          method: "POST",
          path: "/pair/init",
          port: pairArgs.port,
        });
        if (initRes.statusCode !== HTTP_OK) {
          throw new Error(
            `Peer refused pairing request (${String(initRes.statusCode)})`
          );
        }
        const parsed = decodePairInitRes(initRes.body);
        const transcript = {
          initiatorCertFingerprint: ownFingerprint,
          initiatorPeerId: state.peerId,
          initiatorPubB64: initiatorKeys.publicKeyB64,
          responderCertFingerprint: initRes.peerCertFingerprint,
          responderPeerId: parsed.responderPeerId,
          responderPubB64: parsed.responderPubB64,
        };
        const derived = derivePairingKeys({
          peerPublicKeyB64: parsed.responderPubB64,
          privateKey: initiatorKeys.privateKey,
          transcript,
        });
        if (derived.sasCode !== parsed.sasCode) {
          throw new Error("SAS verification mismatch");
        }

        const trackedPeerId = pairArgs.peerIdHint ?? parsed.responderPeerId;
        outboundPairing.set(trackedPeerId, {
          deviceName: parsed.responderDeviceName,
          error: null,
          pairingStatus: "waitingApproval",
          peerId: trackedPeerId,
          sasCode: derived.sasCode,
        });
        emitSnapshot();

        // Poll in background until approved, declined, or expired.
        void (async () => {
          const deadline = Date.now() + INCOMING_REQUEST_TTL_MS;
          while (Date.now() < deadline) {
            // oxlint-disable-next-line no-await-in-loop -- polling pairing status
            await sleep(900);
            try {
              // oxlint-disable-next-line no-await-in-loop -- polling pairing status
              const statusRes = await tlsJsonRequest({
                expectedFingerprint: initRes.peerCertFingerprint,
                headers: { "x-pair-poll-secret": parsed.pollSecret },
                host: pairArgs.host,
                method: "GET",
                path: `/pair/status/${parsed.requestId}`,
                port: pairArgs.port,
              });
              const statusBody = decodePairStatusRes(statusRes.body);
              if (statusBody.status === "pending") {
                continue;
              }
              if (
                statusBody.status === "approved" &&
                statusBody.encryptedPayload !== null
              ) {
                const share = decryptPairingPayload(
                  derived.tunnelKey,
                  statusBody.encryptedPayload,
                  decodeDecryptedShare
                );
                const outboundTokenForResponder = generateSecretToken(32);
                const encryptedAck = encryptPairingPayload(derived.tunnelKey, {
                  lanAddress: ownLanEndpoint(),
                  outboundTokenForResponder,
                  tailscaleAddress: ownTailscaleEndpoint(),
                });
                // oxlint-disable-next-line no-await-in-loop -- final ack
                await tlsJsonRequest({
                  body: { encryptedAck },
                  expectedFingerprint: initRes.peerCertFingerprint,
                  headers: { "x-pair-poll-secret": parsed.pollSecret },
                  host: pairArgs.host,
                  method: "POST",
                  path: `/pair/complete/${parsed.requestId}`,
                  port: pairArgs.port,
                });
                upsertPairedPeer({
                  certFingerprint: initRes.peerCertFingerprint,
                  deviceName: share.deviceName,
                  inboundToken: outboundTokenForResponder,
                  lanAddress:
                    share.lanAddress ??
                    formatHostPort(pairArgs.host, pairArgs.port),
                  lastSyncedAt: null,
                  outboundToken: share.inboundTokenForInitiator,
                  pairedAt: new Date().toISOString(),
                  peerId: share.peerId,
                  tailscaleAddress: share.tailscaleAddress,
                });
                outboundPairing.delete(trackedPeerId);
                emitSnapshot();
                eventSink.onPairingCompleted?.({
                  deviceName: share.deviceName,
                  ownerId: share.ownerId,
                  ownerMnemonic: share.ownerMnemonic,
                  peerId: share.peerId,
                });
                return;
              }
              outboundPairing.set(trackedPeerId, {
                deviceName: parsed.responderDeviceName,
                error:
                  statusBody.status === "declined"
                    ? "Pairing declined on remote device."
                    : "Pairing request expired.",
                pairingStatus: "failed",
                peerId: trackedPeerId,
                sasCode: null,
              });
              emitSnapshot();
              return;
            } catch {
              // Retry until deadline.
            }
          }
          outboundPairing.delete(trackedPeerId);
          emitSnapshot();
        })();

        return {
          deviceName: parsed.responderDeviceName,
          peerId: parsed.responderPeerId,
          requestId: parsed.requestId,
          sasCode: derived.sasCode,
        };
      };

      return SyncCoordinator.of({
        addCustomRelay: (rawUrl) =>
          Effect.sync(() => {
            const normalized = normalizeRelayUrl(rawUrl);
            const existing = state.customRelays.find(
              (r) => r.url === normalized
            );
            if (existing !== undefined) {
              return existing;
            }
            const record: CustomRelayRecord = {
              addedAt: new Date().toISOString(),
              id: generateSecretToken(8),
              url: normalized,
            };
            persistState({
              ...state,
              customRelays: [...state.customRelays, record],
            });
            emitSnapshot();
            return record;
          }),
        approveIncomingRequest: (requestId, ownerMnemonic, ownerId) =>
          Effect.sync(() => {
            pruneExpired();
            const pending = incomingRequests.get(requestId);
            if (pending === undefined || pending.status !== "pending") {
              return false;
            }
            const inboundTokenForInitiator = generateSecretToken(32);
            const encryptedPayload = encryptPairingPayload(pending.tunnelKey, {
              deviceName: config.deviceName,
              inboundTokenForInitiator,
              lanAddress: ownLanEndpoint(),
              ownerId,
              ownerMnemonic,
              peerId: state.peerId,
              tailscaleAddress: ownTailscaleEndpoint(),
            });
            pending.encryptedPayload = encryptedPayload;
            pending.status = "approved";

            // Reserve peer record immediately; outboundToken updates on /pair/complete.
            upsertPairedPeer({
              certFingerprint: pending.initiatorCertFingerprint,
              deviceName: pending.deviceName,
              inboundToken: inboundTokenForInitiator,
              lanAddress: pending.initiatorLanAddress,
              lastSyncedAt: null,
              outboundToken: generateSecretToken(32),
              pairedAt: new Date().toISOString(),
              peerId: pending.peerId,
              tailscaleAddress: pending.initiatorTailscaleAddress,
            });
            emitSnapshot();
            return true;
          }),
        cancelPairingSession: () =>
          Effect.sync(() => {
            activeSession = null;
            emitSnapshot();
          }),
        declineIncomingRequest: (requestId) =>
          Effect.sync(() => {
            const pending = incomingRequests.get(requestId);
            if (pending !== undefined) {
              pending.status = "declined";
              emitSnapshot();
            }
          }),
        getSnapshot: () => buildSnapshot(),
        joinWithInput: (input) =>
          Effect.tryPromise({
            catch: (error) =>
              error instanceof Error ? error : new Error(String(error)),
            try: async (): Promise<JoinLibraryResult> => {
              const parsed = parsePairingInput(input);
              if (parsed.kind === "invalid") {
                throw new Error(parsed.reason);
              }
              if (parsed.kind === "link") {
                return await redeemFromLink(parsed.payload);
              }
              if (parsed.kind === "code") {
                return await redeemFromCode(parsed.digits);
              }
              // URL input: probe if it's a Bookmark peer first, otherwise add as custom Evolu relay.
              const urlObj = new URL(parsed.url);
              const probePort =
                urlObj.port === ""
                  ? RELAY_PORT
                  : Math.trunc(Number(urlObj.port));
              try {
                const probe = await tlsJsonRequest({
                  host: urlObj.hostname,
                  method: "GET",
                  path: "/health",
                  port: probePort,
                });
                if (
                  probe.statusCode === HTTP_OK &&
                  typeof probe.body === "object" &&
                  probe.body !== null &&
                  (probe.body as { service?: unknown }).service ===
                    "bookmark-sync"
                ) {
                  const initiated = await initiateInteractivePairing({
                    host: urlObj.hostname,
                    port: probePort,
                  });
                  return {
                    deviceName: initiated.deviceName,
                    kind: "pendingApproval",
                    peerId: initiated.peerId,
                    requestId: initiated.requestId,
                    sasCode: initiated.sasCode,
                  };
                }
              } catch {
                // Not a Bookmark TLS peer; treat as custom Evolu relay URL.
              }
              const normalized = normalizeRelayUrl(parsed.url);
              const existing = state.customRelays.find(
                (r) => r.url === normalized
              );
              if (existing !== undefined) {
                return { kind: "customRelayAdded", relay: existing };
              }
              const record: CustomRelayRecord = {
                addedAt: new Date().toISOString(),
                id: generateSecretToken(8),
                url: normalized,
              };
              persistState({
                ...state,
                customRelays: [...state.customRelays, record],
              });
              emitSnapshot();
              return { kind: "customRelayAdded", relay: record };
            },
          }),
        pairWithNearbyPeer: (peerId) =>
          Effect.tryPromise({
            catch: (error) =>
              error instanceof Error ? error : new Error(String(error)),
            try: async (): Promise<InitiateNearbyPairingResult> => {
              const peer = mdns
                .getNearbyPeers()
                .find((item) => item.peerId === peerId);
              if (peer === undefined) {
                throw new Error("Device is no longer visible on local Wi-Fi");
              }
              return await initiateInteractivePairing({
                host: peer.host,
                peerIdHint: peer.peerId,
                port: peer.port,
              });
            },
          }),
        refreshDiscovery: () =>
          Effect.gen(function* refreshAll() {
            yield* tailscale.refresh();
            const snapshot = buildSnapshot();
            emitSnapshot();
            return snapshot;
          }),
        removeCustomRelay: (id) =>
          Effect.sync(() => {
            persistState({
              ...state,
              customRelays: state.customRelays.filter((r) => r.id !== id),
            });
            emitSnapshot();
          }),
        removePairedPeer: (peerId) =>
          Effect.sync(() => {
            closePeerSockets(peerId);
            persistState({
              ...state,
              pairedPeers: state.pairedPeers.filter((p) => p.peerId !== peerId),
            });
            emitSnapshot();
          }),
        setEventSink: (sink) => {
          eventSink = sink;
        },
        setMdnsEnabled: (enabled) =>
          Effect.gen(function* toggleMdns() {
            persistState({
              ...state,
              settings: { ...state.settings, mdnsEnabled: enabled },
            });
            if (!enabled) {
              for (const peer of state.pairedPeers) {
                closePeerSockets(peer.peerId, "lan");
              }
            }
            yield* mdns.setEnabled(enabled, {
              deviceName: config.deviceName,
              peerId: state.peerId,
              port: actualGatewayPort,
            });
            emitSnapshot();
          }),
        setTailscaleEnabled: (enabled) =>
          Effect.sync(() => {
            persistState({
              ...state,
              settings: { ...state.settings, tailscaleEnabled: enabled },
            });
            if (!enabled) {
              for (const peer of state.pairedPeers) {
                closePeerSockets(peer.peerId, "tailscale");
              }
            }
            emitSnapshot();
          }),
        startPairingSession: (ownerMnemonic, ownerId) =>
          Effect.sync(() => {
            const digits = generatePairingDigits();
            const code = formatPairingCode(digits);
            const sessionId = generateSecretToken(12);
            const sessionToken = generateSecretToken(24);
            const responderKeys = generateEphemeralX25519();

            const endpoints: string[] = [];
            const lan = ownLanEndpoint();
            if (lan !== null) {
              endpoints.push(`wss://${lan}`);
            }
            const ts = ownTailscaleEndpoint();
            if (ts !== null) {
              endpoints.push(`wss://${ts}`);
            }
            if (endpoints.length === 0) {
              endpoints.push(`wss://127.0.0.1:${String(actualGatewayPort)}`);
            }

            const pairingLink = encodePairingLink({
              certFingerprint: ownFingerprint,
              deviceName: config.deviceName,
              endpoints,
              peerId: state.peerId,
              sessionId,
              token: sessionToken,
              v: 1,
            });
            const expiresAtMs = Date.now() + PAIRING_TTL_MS;
            activeSession = {
              code,
              digits,
              expiresAtMs,
              failedAttempts: 0,
              ownerId,
              ownerMnemonic,
              pairingLink,
              responderKeys,
              sessionId,
              sessionToken,
            };
            emitSnapshot();
            return {
              code,
              expiresAt: new Date(expiresAtMs).toISOString(),
              pairingLink,
            };
          }),
      });
    })
  );

export const SyncCoordinatorLive: Layer.Layer<
  SyncCoordinator,
  never,
  Config | EvoluRelay | Logger | MdnsDiscovery | Tailscale
> = makeSyncCoordinatorLive();
