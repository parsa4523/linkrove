// Shared WebSocket framing, error response, URL parsing, and bidirectional
// proxy helpers for the peer sync gateway and loopback bridge.
import type { Duplex } from "node:stream";

import { WebSocket } from "ws";

export const MAX_WS_FRAME_BYTES = 2 * 1024 * 1024;
export const MAX_PENDING_WS_FRAMES = 256;

const OWNER_ID_PATTERN = /^[A-Za-z0-9_-]{10,128}$/u;

/**
 * Pure URL parser matching Evolu's `parseOwnerIdFromOwnerWebSocketTransportUrl`
 * without statically importing `@evolu/common` (preserving the polyfill-first
 * load invariant in Electron main).
 */
export const parseOwnerIdFromTransportUrl = (url: string): string | null => {
  const queryStart = url.indexOf("?");
  if (queryStart === -1) {
    return null;
  }
  const ownerIds = new URLSearchParams(url.slice(queryStart + 1)).getAll(
    "ownerId"
  );
  if (ownerIds.length !== 1) {
    return null;
  }
  const candidate = ownerIds[0] ?? "";
  return OWNER_ID_PATTERN.test(candidate) ? candidate : null;
};

export const respondWsError = (
  socket: Duplex,
  statusCode: number,
  message: string
): void => {
  if (socket.destroyed) {
    return;
  }
  try {
    socket.write(`HTTP/1.1 ${String(statusCode)} ${message}\r\n\r\n`);
  } catch {
    // Ignore write failures on half-closed sockets.
  }
  socket.destroy();
};

const rawDataToBuffer = (data: WebSocket.RawData): Buffer => {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data);
  }
  return Buffer.from(String(data), "utf-8");
};

export const toWsPayload = (
  data: WebSocket.RawData,
  isBinary: boolean
): Buffer | string => {
  const buf = rawDataToBuffer(data);
  return isBinary ? buf : buf.toString("utf-8");
};

export const safeCloseWs = (ws: WebSocket): void => {
  if (ws.readyState === WebSocket.CONNECTING) {
    ws.terminate();
    return;
  }
  if (ws.readyState === WebSocket.OPEN) {
    ws.close();
  }
};

export const pipeWebSockets = (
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
  let closed = false;

  const closeBoth = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    pendingToUpstream.length = 0;
    safeCloseWs(downstream);
    safeCloseWs(upstream);
    onClose();
  };

  const sendChecked = (
    target: WebSocket,
    data: Buffer | string,
    binary: boolean
  ): void => {
    target.send(data, { binary }, (sendFailure) => {
      if (sendFailure !== undefined) {
        closeBoth();
      }
    });
  };

  const flushPending = (): void => {
    while (
      pendingToUpstream.length > 0 &&
      upstream.readyState === WebSocket.OPEN
    ) {
      if (closed) {
        break;
      }
      const next = pendingToUpstream.shift();
      if (next === undefined) {
        break;
      }
      sendChecked(upstream, next.data, next.binary);
    }
  };

  upstream.on("open", () => {
    if (closed) {
      safeCloseWs(upstream);
      return;
    }
    upstreamOpen = true;
    flushPending();
  });

  downstream.on("message", (data, isBinary) => {
    if (closed) {
      return;
    }
    const payload = toWsPayload(data, isBinary);
    if (!upstreamOpen) {
      if (pendingToUpstream.length >= MAX_PENDING_WS_FRAMES) {
        // Terminate on buffer overflow rather than silently dropping frames.
        closeBoth();
        return;
      }
      pendingToUpstream.push({ binary: isBinary, data: payload });
      return;
    }
    if (upstream.readyState === WebSocket.OPEN) {
      sendChecked(upstream, payload, isBinary);
      onActivity();
    }
  });

  upstream.on("message", (data, isBinary) => {
    if (closed || downstream.readyState !== WebSocket.OPEN) {
      return;
    }
    const payload = toWsPayload(data, isBinary);
    sendChecked(downstream, payload, isBinary);
    onActivity();
  });

  downstream.on("close", closeBoth);
  upstream.on("close", closeBoth);
  downstream.on("error", closeBoth);
  upstream.on("error", closeBoth);
};
