import { encodeFrame, parseFrame } from "@bookmark/extension-protocol";
import type { WireMessage } from "@bookmark/extension-protocol";

export interface ReconnectTiming {
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface SocketEvents {
  onClose: () => void;
  onConnecting?: () => void;
  onFrame: (message: WireMessage) => void;
  onFrameError?: (reason: string) => void;
  onOpen: () => void;
}

export type SocketState = "closed" | "connecting" | "open";

export interface MessageEventLike {
  readonly data: unknown;
}

export interface WebSocketLike {
  addEventListener: {
    (type: "close" | "open", listener: () => void): void;
    (type: "message", listener: (event: MessageEventLike) => void): void;
  };
  close: () => void;
  readonly readyState: number;
  send: (data: string) => void;
}

export interface SocketOptions {
  createWebSocket?: (url: string) => WebSocketLike;
  events: SocketEvents;
  /** Returns a pseudo-random number in [0, 1) used for backoff jitter. */
  jitter: () => number;
  timing: ReconnectTiming;
  url: string;
}

export interface SocketClient {
  close: () => void;
  open: () => void;
  reopen: () => void;
  sendFrame: (message: WireMessage) => boolean;
  readonly state: SocketState;
}

const WS_CONNECTING = 0;
const WS_OPEN = 1;

const defaultCreateWebSocket = (url: string): WebSocketLike =>
  new WebSocket(url);

const backoffDelay = (
  attempt: number,
  timing: ReconnectTiming,
  jitter: () => number
): number => {
  const exponential = Math.min(
    timing.maxDelayMs,
    timing.baseDelayMs * 2 ** attempt
  );
  return exponential + Math.floor(jitter() * timing.baseDelayMs);
};

/**
 * WebSocket with Schedule-like reconnect: exponential backoff (1s -> 30s) plus
 * jitter, reset on a successful open. open() is idempotent so alarms and
 * keepalive paths can call it freely.
 */
export class ReconnectingSocket implements SocketClient {
  private attempt = 0;
  private closed = false;
  private readonly createWebSocket: (url: string) => WebSocketLike;
  private readonly events: SocketEvents;
  private readonly jitter: () => number;
  private reconnectHandle: ReturnType<typeof setTimeout> | null = null;
  private readonly timing: ReconnectTiming;
  private readonly url: string;
  private webSocket: WebSocketLike | null = null;

  constructor(options: SocketOptions) {
    this.createWebSocket = options.createWebSocket ?? defaultCreateWebSocket;
    this.events = options.events;
    this.jitter = options.jitter;
    this.timing = options.timing;
    this.url = options.url;
  }

  get state(): SocketState {
    const socket = this.webSocket;
    if (socket === null) {
      return "closed";
    }
    if (socket.readyState === WS_OPEN) {
      return "open";
    }
    if (socket.readyState === WS_CONNECTING) {
      return "connecting";
    }
    return "closed";
  }

  /** Connect now unless a socket is already open or connecting. */
  open(): void {
    this.closed = false;
    const socket = this.webSocket;
    if (
      socket !== null &&
      (socket.readyState === WS_OPEN || socket.readyState === WS_CONNECTING)
    ) {
      return;
    }
    this.clearReconnectTimer();

    let next: WebSocketLike;
    try {
      next = this.createWebSocket(this.url);
    } catch {
      this.webSocket = null;
      this.events.onClose();
      this.scheduleReconnect();
      return;
    }

    this.webSocket = next;
    this.events.onConnecting?.();

    next.addEventListener("open", () => {
      if (this.webSocket !== next) {
        return;
      }
      this.attempt = 0;
      this.events.onOpen();
    });
    next.addEventListener("message", (event: MessageEventLike) => {
      if (this.webSocket !== next) {
        return;
      }
      this.handleMessage(event);
    });
    next.addEventListener("close", () => {
      if (this.webSocket === next) {
        this.webSocket = null;
        this.events.onClose();
        this.scheduleReconnect();
      }
    });
  }

  /** Drop any socket and reconnect immediately with a fresh backoff budget. */
  reopen(): void {
    this.closed = false;
    this.attempt = 0;
    this.clearReconnectTimer();
    const socket = this.webSocket;
    this.webSocket = null;
    if (socket !== null) {
      try {
        socket.close();
      } catch {
        // Ignore close errors on an already failing socket.
      }
    }
    this.open();
  }

  /** Stop reconnecting entirely. */
  close(): void {
    this.closed = true;
    this.clearReconnectTimer();
    const socket = this.webSocket;
    this.webSocket = null;
    if (socket !== null) {
      try {
        socket.close();
      } catch {
        // Ignore close errors on teardown.
      }
    }
  }

  sendFrame(message: WireMessage): boolean {
    const socket = this.webSocket;
    if (socket === null || socket.readyState !== WS_OPEN) {
      return false;
    }
    try {
      socket.send(encodeFrame(message));
      return true;
    } catch {
      return false;
    }
  }

  private handleMessage(event: MessageEventLike): void {
    const { data } = event;
    if (typeof data !== "string") {
      return;
    }
    const parsed = parseFrame(data);
    if (parsed.ok) {
      this.events.onFrame(parsed.value);
      return;
    }
    this.events.onFrameError?.(parsed.error);
  }

  private scheduleReconnect(): void {
    if (this.closed) {
      return;
    }
    this.clearReconnectTimer();
    const delay = backoffDelay(this.attempt, this.timing, this.jitter);
    this.attempt += 1;
    this.reconnectHandle = setTimeout(() => {
      this.reconnectHandle = null;
      if (!this.closed) {
        this.open();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectHandle === null) {
      return;
    }
    clearTimeout(this.reconnectHandle);
    this.reconnectHandle = null;
  }
}
