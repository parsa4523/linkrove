// Local loopback WebSocket bridge (127.0.0.1:0) for Evolu's SharedWorker:
// accepts plain ws://127.0.0.1:<bridgePort>/peer/<peerId>/?ownerId=<id> and
// tunnels it over pinned-cert wss:// with multi-endpoint failover.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";

import { Schema } from "effect";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";

import type { LoggerService } from "../logger.ts";
import type { PairedPeerRecord } from "../sync-identity.ts";
import {
  HTTP_BAD_REQUEST,
  HTTP_NOT_FOUND,
  HTTP_OK,
} from "./pairing-machine.ts";
import {
  dialPeerUpstream,
  parseHostPort,
  tlsJsonRequest,
} from "./peer-tls-client.ts";
import type { PeerEndpointCandidate } from "./peer-tls-client.ts";
import {
  MAX_WS_FRAME_BYTES,
  parseOwnerIdFromTransportUrl,
  pipeWebSockets,
  respondWsError,
  safeCloseWs,
} from "./ws-utils.ts";

export const PEER_PATH_PREFIX = "/peer/";

export type PeerTransportKind = "lan" | "tailscale" | "offline";

export interface LivePeerRuntime {
  activeTransport: PeerTransportKind;
  connected: boolean;
  lastError: string | null;
  readonly sockets: Set<WebSocket>;
}

const PeerInfoResponseSchema = Schema.Struct({
  deviceName: Schema.String,
  peerId: Schema.String,
  tailscaleAddress: Schema.NullOr(Schema.String),
});

const decodePeerInfoRes = Schema.decodeUnknownSync(PeerInfoResponseSchema);

export interface LoopbackBridgeDeps {
  readonly candidateEndpointsForPeer: (
    peer: PairedPeerRecord
  ) => readonly PeerEndpointCandidate[];
  readonly emitSnapshot: () => void;
  readonly getPeer: (peerId: string) => PairedPeerRecord | undefined;
  readonly logger: LoggerService;
  readonly touchPeerSynced: (peerId: string) => void;
  readonly upsertPairedPeer: (record: PairedPeerRecord) => void;
}

export interface LoopbackBridge {
  readonly close: () => Promise<void>;
  readonly closeOutboundSockets: (
    peerId: string,
    transportFilter?: "lan" | "tailscale"
  ) => void;
  readonly getRuntime: (peerId: string) => LivePeerRuntime | undefined;
  readonly listen: () => Promise<number>;
}

export const createLoopbackBridge = (
  deps: LoopbackBridgeDeps
): LoopbackBridge => {
  const peerRuntime = new Map<string, LivePeerRuntime>();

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

  const bridgeServer = http.createServer((_req, res) => {
    res.writeHead(426, { connection: "Upgrade", upgrade: "websocket" });
    res.end();
  });

  const bridgeWss = new WebSocketServer({
    maxPayload: MAX_WS_FRAME_BYTES,
    noServer: true,
  });

  bridgeServer.on("error", (error) => {
    deps.logger.error("sync bridge server error", { error: error.message });
  });
  bridgeWss.on("error", (error) => {
    deps.logger.error("sync bridge wss error", { error: error.message });
  });

  bridgeServer.on("upgrade", (req, socket, head) => {
    // oxlint-disable-next-line no-empty-function -- swallow raw upgrade socket errors
    socket.on("error", () => {});

    const reqUrl = req.url ?? "";
    if (!reqUrl.startsWith(PEER_PATH_PREFIX)) {
      respondWsError(socket, HTTP_NOT_FOUND, "Not Found");
      return;
    }
    const rest = reqUrl.slice(PEER_PATH_PREFIX.length);
    const slash = rest.indexOf("/");
    const peerId = slash === -1 ? rest.split("?")[0] : rest.slice(0, slash);
    const ownerId = parseOwnerIdFromTransportUrl(reqUrl);
    if (peerId === undefined || peerId === "" || ownerId === null) {
      respondWsError(socket, HTTP_BAD_REQUEST, "Bad Request");
      return;
    }
    const peer = deps.getPeer(peerId);
    if (peer === undefined) {
      respondWsError(socket, HTTP_NOT_FOUND, "Unknown Peer");
      return;
    }
    const endpoints = deps.candidateEndpointsForPeer(peer);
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
    dialPeerUpstream({
      endpoints,
      isCancelled: () => clientClosedEarly || socket.destroyed,
      onAllFailed: (reason) => {
        socket.off("close", onEarlyClose);
        socket.off("error", onEarlyClose);
        rt.connected = false;
        rt.activeTransport = "offline";
        rt.lastError = reason;
        respondWsError(socket, 502, "Peer Unavailable");
        deps.emitSnapshot();
      },
      onConnected: (upstream, kind, matchedEndpoint) => {
        socket.off("close", onEarlyClose);
        socket.off("error", onEarlyClose);
        if (clientClosedEarly || socket.destroyed) {
          safeCloseWs(upstream);
          return;
        }
        bridgeWss.handleUpgrade(req, socket, head, (downstream) => {
          rt.sockets.add(downstream);
          rt.connected = true;
          rt.activeTransport = kind;
          rt.lastError = null;
          deps.emitSnapshot();

          // Opportunistically refresh peer's Tailscale / device name.
          // Re-check current state before upserting so a peer removed mid-flight
          // is never resurrected from a stale closure.
          try {
            const ep = parseHostPort(matchedEndpoint);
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
                  if (infoRes.statusCode !== HTTP_OK) {
                    return;
                  }
                  const info = decodePeerInfoRes(infoRes.body);
                  const latestPeer = deps.getPeer(peer.peerId);
                  if (latestPeer === undefined) {
                    return;
                  }
                  if (
                    info.tailscaleAddress !== latestPeer.tailscaleAddress ||
                    info.deviceName !== latestPeer.deviceName
                  ) {
                    deps.upsertPairedPeer({
                      ...latestPeer,
                      deviceName: info.deviceName,
                      tailscaleAddress:
                        info.tailscaleAddress ?? latestPeer.tailscaleAddress,
                    });
                  }
                } catch {
                  // Best-effort metadata refresh.
                }
              })();
            }
          } catch {
            // Ignore unparseable endpoint for metadata refresh.
          }

          pipeWebSockets(
            downstream,
            upstream,
            () => {
              deps.touchPeerSynced(peer.peerId);
            },
            () => {
              rt.sockets.delete(downstream);
              if (rt.sockets.size === 0) {
                rt.connected = false;
                rt.activeTransport = "offline";
              }
              deps.emitSnapshot();
            }
          );
        });
      },
      ownerId,
      peer,
    });
  });

  const listen = (): Promise<number> => {
    const { promise, reject, resolve } = Promise.withResolvers<number>();
    const onError = (err: Error): void => {
      bridgeServer.removeAllListeners("listening");
      reject(err);
    };
    bridgeServer.once("listening", () => {
      bridgeServer.off("error", onError);
      const addr = bridgeServer.address() as AddressInfo | null;
      resolve(addr?.port ?? 0);
    });
    bridgeServer.once("error", onError);
    bridgeServer.listen(0, "127.0.0.1");
    return promise;
  };

  const closeOutboundSockets = (
    peerId: string,
    transportFilter?: "lan" | "tailscale"
  ): void => {
    const rt = peerRuntime.get(peerId);
    if (
      rt !== undefined &&
      (transportFilter === undefined || rt.activeTransport === transportFilter)
    ) {
      for (const socket of rt.sockets) {
        safeCloseWs(socket);
      }
      rt.sockets.clear();
      rt.connected = false;
      rt.activeTransport = "offline";
    }
  };

  const close = async (): Promise<void> => {
    for (const peerId of peerRuntime.keys()) {
      closeOutboundSockets(peerId);
    }
    for (const client of bridgeWss.clients) {
      client.terminate();
    }
    bridgeServer.closeAllConnections();
    await promisify((done: () => void) => {
      bridgeWss.close(done);
    })();
    if (bridgeServer.listening) {
      await promisify((done: () => void) => {
        bridgeServer.close(done);
      })();
    }
  };

  return {
    close,
    closeOutboundSockets,
    getRuntime: (peerId) => peerRuntime.get(peerId),
    listen,
  };
};
