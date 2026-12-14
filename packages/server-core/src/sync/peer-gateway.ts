// HTTPS/WSS Peer Gateway (:49872): authenticates paired peers via bearer token
// + owner allowlist, tags inbound sockets by transport ("mdns" | "tailscale" |
// "other"), serves pairing routes, and proxies authorized WS connections to
// the embedded loopback Evolu relay.
import { once } from "node:events";
import type http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";

import { WebSocket, WebSocketServer } from "ws";

import type { LoggerService } from "../logger.ts";
import { tokensEqual } from "../pairing.ts";
import type { PairedPeerRecord } from "../sync-identity.ts";
import { isLoopbackAddress, isTailscaleAddress } from "../tailscale.ts";
import {
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_OK,
  HTTP_UNAUTHORIZED,
  sendJson,
} from "./pairing-machine.ts";
import type { PairingMachine } from "./pairing-machine.ts";
import {
  MAX_WS_FRAME_BYTES,
  parseOwnerIdFromTransportUrl,
  pipeWebSockets,
  respondWsError,
  safeCloseWs,
} from "./ws-utils.ts";

const TOKEN_PATH_PREFIX = "/t/";

export type InboundTransportKind = "mdns" | "tailscale" | "other";

export interface TrackedInboundSocket {
  readonly socket: WebSocket;
  readonly transport: InboundTransportKind;
}

export const extractBearerToken = (
  req: http.IncomingMessage
): string | null => {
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

/**
 * Tag an inbound peer socket by transport so toggling mDNS or Tailscale off
 * closes matching live inbound sockets immediately.
 */
export const classifyInboundTransport = (
  remoteAddress: string | undefined,
  peer?: PairedPeerRecord
): InboundTransportKind => {
  if (isTailscaleAddress(remoteAddress)) {
    return "tailscale";
  }
  if (remoteAddress !== undefined && !isLoopbackAddress(remoteAddress)) {
    return "mdns";
  }
  // Loopback peer connections occur in local/test topologies where
  // advertiseHost is 127.0.0.1; infer transport from the peer's recorded endpoints.
  if (peer !== undefined) {
    if (
      peer.lanAddress !== null &&
      (peer.lanAddress.startsWith("127.0.0.1:") ||
        peer.lanAddress.startsWith("[::1]:"))
    ) {
      return "mdns";
    }
    if (
      peer.tailscaleAddress !== null &&
      (peer.tailscaleAddress.startsWith("127.0.0.1:") ||
        peer.tailscaleAddress.startsWith("[::1]:"))
    ) {
      return "tailscale";
    }
  }
  return "other";
};

export interface PeerGatewayDeps {
  readonly certPem: string;
  readonly deviceName: string;
  readonly emitSnapshot: () => void;
  readonly getEvoluRelayPort: () => number;
  readonly getOwnPeerId: () => string;
  readonly getOwnTailscaleEndpoint: () => string | null;
  readonly getPairedPeers: () => readonly PairedPeerRecord[];
  readonly hasOwner: (ownerId: string) => boolean;
  readonly isMdnsEnabled: () => boolean;
  readonly isTailscaleEnabled: () => boolean;
  readonly keyPem: string;
  readonly logger: LoggerService;
  readonly pairing: PairingMachine;
  readonly touchPeerSynced: (peerId: string) => void;
}

export interface PeerGateway {
  readonly close: () => Promise<void>;
  readonly closeInboundSockets: (
    peerId: string,
    transportFilter?: InboundTransportKind
  ) => void;
  readonly hasActiveInbound: (peerId: string) => boolean;
  readonly listen: (requestedPort: number) => Promise<number>;
}

const runAsyncRoute = async (
  res: http.ServerResponse,
  task: Promise<void>
): Promise<void> => {
  try {
    await task;
  } catch {
    if (!res.headersSent && !res.writableEnded) {
      sendJson(res, HTTP_BAD_REQUEST, { error: "Request failed" });
    }
  }
};

export const createPeerGateway = (deps: PeerGatewayDeps): PeerGateway => {
  const inboundSocketsByPeer = new Map<string, Set<TrackedInboundSocket>>();

  const gatewayServer = https.createServer({
    cert: deps.certPem,
    key: deps.keyPem,
  });

  const gatewayWss = new WebSocketServer({
    maxPayload: MAX_WS_FRAME_BYTES,
    noServer: true,
  });

  gatewayServer.on("error", (error) => {
    deps.logger.error("sync gateway server error", { error: error.message });
  });
  gatewayWss.on("error", (error) => {
    deps.logger.error("sync gateway wss error", { error: error.message });
  });

  const isRemoteAllowedByPolicy = (
    remoteAddress: string | undefined,
    peer?: PairedPeerRecord
  ): boolean => {
    const transport = classifyInboundTransport(remoteAddress, peer);
    if (transport === "tailscale") {
      return deps.isTailscaleEnabled();
    }
    if (transport === "mdns") {
      return deps.isMdnsEnabled();
    }
    return true;
  };

  const findPeerByInboundToken = (
    presentedToken: string
  ): PairedPeerRecord | null => {
    for (const peer of deps.getPairedPeers()) {
      if (tokensEqual(peer.inboundToken, presentedToken)) {
        return peer;
      }
    }
    return null;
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
        deviceName: deps.deviceName,
        peerId: deps.getOwnPeerId(),
        tailscaleAddress: deps.getOwnTailscaleEndpoint(),
      });
      return;
    }
    if (reqPath === "/pair/probe" && req.method === "GET") {
      deps.pairing.handlePairProbe(res);
      return;
    }
    if (reqPath === "/pair/init" && req.method === "POST") {
      void runAsyncRoute(res, deps.pairing.handlePairInit(req, res));
      return;
    }
    if (reqPath.startsWith("/pair/status/") && req.method === "GET") {
      deps.pairing.handlePairStatus(
        req,
        res,
        reqPath.slice("/pair/status/".length)
      );
      return;
    }
    if (reqPath.startsWith("/pair/complete/") && req.method === "POST") {
      void runAsyncRoute(
        res,
        deps.pairing.handlePairComplete(
          req,
          res,
          reqPath.slice("/pair/complete/".length)
        )
      );
      return;
    }
    if (reqPath === "/pair/redeem" && req.method === "POST") {
      void runAsyncRoute(res, deps.pairing.handlePairRedeem(req, res));
      return;
    }
    sendJson(res, HTTP_NOT_FOUND, { error: "Not found" });
  });

  gatewayServer.on("upgrade", (req, socket, head) => {
    // oxlint-disable-next-line no-empty-function -- swallow raw upgrade socket errors
    socket.on("error", () => {});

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
    if (!isRemoteAllowedByPolicy(req.socket.remoteAddress, peer)) {
      respondWsError(socket, HTTP_FORBIDDEN, "Forbidden");
      return;
    }
    const ownerId =
      req.url === undefined ? null : parseOwnerIdFromTransportUrl(req.url);
    if (ownerId === null) {
      respondWsError(socket, HTTP_BAD_REQUEST, "Bad Request");
      return;
    }
    const relayPort = deps.getEvoluRelayPort();
    if (!deps.hasOwner(ownerId) || relayPort <= 0) {
      respondWsError(socket, HTTP_UNAUTHORIZED, "Unauthorized");
      return;
    }

    const transport = classifyInboundTransport(req.socket.remoteAddress, peer);

    gatewayWss.handleUpgrade(req, socket, head, (downstream) => {
      const tracked: TrackedInboundSocket = { socket: downstream, transport };
      let set = inboundSocketsByPeer.get(peer.peerId);
      if (set === undefined) {
        set = new Set();
        inboundSocketsByPeer.set(peer.peerId, set);
      }
      set.add(tracked);
      deps.emitSnapshot();

      const upstream = new WebSocket(
        `ws://127.0.0.1:${String(relayPort)}/?ownerId=${ownerId}`
      );
      pipeWebSockets(
        downstream,
        upstream,
        () => {
          deps.touchPeerSynced(peer.peerId);
        },
        () => {
          inboundSocketsByPeer.get(peer.peerId)?.delete(tracked);
          deps.emitSnapshot();
        }
      );
    });
  });

  const listen = async (requestedPort: number): Promise<number> => {
    const tryListen = async (port: number): Promise<void> => {
      const { promise, reject, resolve } = Promise.withResolvers<boolean>();
      const detach = (): void => {
        gatewayServer.removeAllListeners("listening");
      };
      const onError = (err: Error): void => {
        detach();
        reject(err);
      };
      gatewayServer.once("listening", () => {
        gatewayServer.off("error", onError);
        resolve(true);
      });
      gatewayServer.once("error", onError);
      gatewayServer.listen(port);
      await promise;
    };

    try {
      await tryListen(requestedPort);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "EADDRINUSE" && requestedPort !== 0) {
        deps.logger.warn(
          `sync gateway port ${String(requestedPort)} in use; falling back to ephemeral port`
        );
        await tryListen(0);
      } else {
        throw error;
      }
    }
    const addr = gatewayServer.address() as AddressInfo | null;
    if (addr === null) {
      await once(gatewayServer, "listening");
    }
    return (
      (gatewayServer.address() as AddressInfo | null)?.port ?? requestedPort
    );
  };

  const closeInboundSockets = (
    peerId: string,
    transportFilter?: InboundTransportKind
  ): void => {
    const inbound = inboundSocketsByPeer.get(peerId);
    if (inbound === undefined) {
      return;
    }
    for (const tracked of inbound) {
      if (
        transportFilter === undefined ||
        tracked.transport === transportFilter
      ) {
        inbound.delete(tracked);
        safeCloseWs(tracked.socket);
      }
    }
    if (inbound.size === 0) {
      inboundSocketsByPeer.delete(peerId);
    }
  };

  const close = async (): Promise<void> => {
    for (const peerId of inboundSocketsByPeer.keys()) {
      closeInboundSockets(peerId);
    }
    for (const client of gatewayWss.clients) {
      client.terminate();
    }
    gatewayServer.closeAllConnections();
    await promisify((done: () => void) => {
      gatewayWss.close(done);
    })();
    if (gatewayServer.listening) {
      await promisify((done: () => void) => {
        gatewayServer.close(done);
      })();
    }
  };

  return {
    close,
    closeInboundSockets,
    hasActiveInbound: (peerId) =>
      (inboundSocketsByPeer.get(peerId)?.size ?? 0) > 0,
    listen,
  };
};
