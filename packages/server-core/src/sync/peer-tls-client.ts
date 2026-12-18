// Handshake-time pinned TLS client for peer JSON RPCs and upstream WebSocket
// dialing. Verifies the peer's X.509 SHA-256 fingerprint right on TLS
// `secureConnect` BEFORE any HTTP headers, bearer tokens, bodies, or WS
// Upgrade frames are written to the wire.
import type http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import tls from "node:tls";
import type { TLSSocket } from "node:tls";

import { RELAY_PORT } from "@linkrove/extension-protocol";
import { WebSocket } from "ws";

import type { PairedPeerRecord } from "../sync-identity.ts";
import { certFingerprintFromDer, fingerprintsMatch } from "../x509.ts";

export const REQUEST_TIMEOUT_MS = 5000;
export const MAX_JSON_RESPONSE_BYTES = 256 * 1024;

export interface TlsJsonRequestArgs {
  readonly body?: unknown;
  readonly expectedFingerprint?: string;
  readonly headers?: Record<string, string>;
  readonly host: string;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly port: number;
  readonly timeoutMs?: number;
}

export interface TlsJsonResponse {
  readonly body: unknown;
  readonly peerCertFingerprint: string;
  readonly statusCode: number;
}

export interface PeerEndpointCandidate {
  readonly endpoint: string;
  readonly kind: "lan" | "tailscale";
}

export const formatHostPort = (host: string, port: number): string => {
  const clean =
    host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `${clean}:${String(port)}`;
};

export const parseHostPort = (
  endpoint: string
): { readonly host: string; readonly port: number } => {
  const stripped = endpoint.replace(/^wss?:\/\//u, "").replace(/\/.*$/u, "");
  const url = new URL(`https://${stripped}`);
  const port = url.port === "" ? RELAY_PORT : Math.trunc(Number(url.port));
  return { host: url.hostname, port };
};

interface PinnedTlsResult {
  readonly peerCertFingerprint: string;
  readonly socket: TLSSocket;
}

/**
 * Establish a TLS connection and validate the peer certificate fingerprint
 * during `secureConnect` before handing the socket to HTTP/WebSocket layers.
 */
export const connectPinnedTls = (args: {
  readonly expectedFingerprint?: string;
  readonly host: string;
  readonly port: number;
  readonly timeoutMs?: number;
}): Promise<PinnedTlsResult> => {
  const { promise, reject, resolve } = Promise.withResolvers<PinnedTlsResult>();
  let settled = false;
  const timeoutMs = args.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const socket = tls.connect({
    host: args.host,
    port: args.port,
    rejectUnauthorized: false,
    ...(isIP(args.host) === 0 ? { servername: args.host } : {}),
  });

  const cleanup = (): void => {
    socket.setTimeout(0);
    socket.removeAllListeners("secureConnect");
    socket.removeAllListeners("error");
    socket.removeAllListeners("close");
    socket.removeAllListeners("timeout");
  };

  const fail = (error: Error): void => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    // Attach a no-op listener before destroying so post-reject errors never crash.
    // oxlint-disable-next-line no-empty-function -- swallow post-destroy socket errors
    socket.on("error", () => {});
    socket.destroy();
    reject(error);
  };

  socket.setTimeout(timeoutMs, () => {
    fail(new Error("TLS handshake timed out"));
  });
  socket.once("error", (error: Error) => {
    fail(error);
  });
  socket.once("close", () => {
    fail(new Error("TLS socket closed before handshake completed"));
  });
  socket.once("secureConnect", () => {
    if (settled) {
      return;
    }
    const peerCert = socket.getPeerCertificate(true);
    const peerCertFingerprint =
      peerCert.raw === undefined ? "" : certFingerprintFromDer(peerCert.raw);
    if (
      args.expectedFingerprint !== undefined &&
      !fingerprintsMatch(peerCertFingerprint, args.expectedFingerprint)
    ) {
      fail(new Error("Peer TLS certificate fingerprint mismatch"));
      return;
    }
    settled = true;
    cleanup();
    resolve({ peerCertFingerprint, socket });
  });

  return promise;
};

const readResponseBody = (
  res: http.IncomingMessage,
  req: http.ClientRequest
): Promise<string> => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const chunks: Buffer[] = [];
  let total = 0;
  let settled = false;

  const finishError = (err: Error): void => {
    if (settled) {
      return;
    }
    settled = true;
    req.destroy();
    reject(err);
  };

  res.on("data", (chunk: unknown) => {
    if (settled) {
      return;
    }
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as ArrayBuffer);
    total += buf.byteLength;
    if (total > MAX_JSON_RESPONSE_BYTES) {
      finishError(new Error("Response body too large"));
      return;
    }
    chunks.push(buf);
  });

  res.on("end", () => {
    if (settled) {
      return;
    }
    settled = true;
    resolve(Buffer.concat(chunks).toString("utf-8"));
  });

  res.on("error", (err: Error) => {
    finishError(err);
  });

  res.on("aborted", () => {
    finishError(new Error("Response aborted"));
  });

  req.on("error", (err: Error) => {
    finishError(err);
  });

  return promise;
};

export const tlsJsonRequest = async (
  reqArgs: TlsJsonRequestArgs
): Promise<TlsJsonResponse> => {
  const timeoutMs = reqArgs.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const { peerCertFingerprint, socket } = await connectPinnedTls({
    expectedFingerprint: reqArgs.expectedFingerprint,
    host: reqArgs.host,
    port: reqArgs.port,
    timeoutMs,
  });

  const payload =
    reqArgs.body === undefined
      ? null
      : Buffer.from(JSON.stringify(reqArgs.body), "utf-8");

  const { promise, reject, resolve } = Promise.withResolvers<TlsJsonResponse>();
  let settled = false;
  const req = https.request({
    agent: false,
    createConnection: () => socket,
    headers: {
      connection: "close",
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
    timeout: timeoutMs,
  });

  const fail = (err: Error): void => {
    if (settled) {
      return;
    }
    settled = true;
    req.destroy();
    socket.destroy();
    reject(err);
  };

  req.on("timeout", () => {
    req.destroy(new Error("Pairing request timed out"));
  });

  req.on("error", (err) => {
    fail(err);
  });

  req.once("response", (res) => {
    void (async () => {
      try {
        const text = await readResponseBody(res, req);
        if (settled) {
          return;
        }
        settled = true;
        let body: unknown;
        try {
          body = text === "" ? {} : JSON.parse(text);
        } catch {
          body = text;
        }
        resolve({
          body,
          peerCertFingerprint,
          statusCode: res.statusCode ?? 0,
        });
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      } finally {
        socket.destroy();
      }
    })();
  });

  if (payload !== null) {
    req.write(payload);
  }
  req.end();

  return await promise;
};

export interface DialPeerUpstreamArgs {
  readonly endpoints: readonly PeerEndpointCandidate[];
  readonly isCancelled?: () => boolean;
  readonly onAllFailed: (reason: string) => void;
  readonly onConnected: (
    ws: WebSocket,
    kind: "lan" | "tailscale",
    endpoint: string
  ) => void;
  readonly ownerId: string;
  readonly peer: PairedPeerRecord;
}

/**
 * Dial a paired peer's endpoints sequentially, performing handshake-time TLS
 * fingerprint verification BEFORE sending the WebSocket Upgrade + Bearer token.
 */
export const dialPeerUpstream = (args: DialPeerUpstreamArgs): void => {
  const attempt = async (index: number, lastReason: string): Promise<void> => {
    if (args.isCancelled?.() === true) {
      return;
    }
    const candidate = args.endpoints[index];
    if (candidate === undefined) {
      args.onAllFailed(lastReason);
      return;
    }

    let parsedEndpoint: { readonly host: string; readonly port: number };
    try {
      parsedEndpoint = parseHostPort(candidate.endpoint);
    } catch {
      await attempt(index + 1, "Invalid peer endpoint");
      return;
    }

    let verifiedSocket: TLSSocket;
    try {
      const pinned = await connectPinnedTls({
        expectedFingerprint: args.peer.certFingerprint,
        host: parsedEndpoint.host,
        port: parsedEndpoint.port,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
      verifiedSocket = pinned.socket;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await attempt(index + 1, reason);
      return;
    }

    if (args.isCancelled?.() === true) {
      verifiedSocket.destroy();
      return;
    }

    let settled = false;
    const upstream = new WebSocket(
      `wss://${candidate.endpoint}/?ownerId=${args.ownerId}`,
      {
        createConnection: () => verifiedSocket,
        headers: {
          authorization: `Bearer ${args.peer.outboundToken}`,
        },
        rejectUnauthorized: false,
      }
    );

    const failAndAdvance = (reason: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      upstream.terminate();
      void attempt(index + 1, reason);
    };

    upstream.once("open", () => {
      if (settled) {
        return;
      }
      settled = true;
      if (args.isCancelled?.() === true) {
        upstream.close();
        return;
      }
      args.onConnected(upstream, candidate.kind, candidate.endpoint);
    });

    upstream.on("error", (err) => {
      failAndAdvance(err.message);
    });

    upstream.once("close", () => {
      failAndAdvance("Connection closed before open");
    });
  };

  void attempt(0, "Peer unreachable");
};
