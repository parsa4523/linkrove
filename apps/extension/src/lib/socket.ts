import { encodeFrame, parseFrame } from "@bookmark/extension-protocol";
import type { WireMessage } from "@bookmark/extension-protocol";

export interface ReconnectTiming {
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface SocketEvents {
  onClose: () => void;
  onFrame: (message: WireMessage) => void;
  onFrameError?: (reason: string) => void;
  onOpen: () => void;
}

export type SocketState = "closed" | "connecting" | "open";

interface SocketOptions {
  events: SocketEvents;
  /** Returns a pseudo-random number in [0, 1) used for backoff jitter. */
  jitter: () => number;
  timing: ReconnectTiming;
  url: string;
}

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
export class ReconnectingSocket {
  private attempt = 0;
  private readonly events: SocketEvents;
  private readonly jitter: () => number;
  private reconnectHandle: ReturnType<typeof setTimeout> | null = null;
  private readonly timing: ReconnectTiming;
  private readonly url: string;
  private webSocket: WebSocket | null = null;

  constructor(options: SocketOptions) {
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
    if (socket.readyState === WebSocket.OPEN) {
      return "open";
    }
    return "connecting";
  }

  /** Connect now unless a socket is already open or connecting. */
  open(): void {
    const socket = this.webSocket;
    if (socket !== null && socket.readyState !== WebSocket.CLOSED) {
      return;
    }
    this.clearReconnectTimer();

    const next = new WebSocket(this.url);
    this.webSocket = next;
    next.addEventListener("open", () => {
      this.attempt = 0;
      this.events.onOpen();
    });
    next.addEventListener("message", (event: MessageEvent) => {
      this.handleMessage(event);
    });
    next.addEventListener("close", () => {
      if (this.webSocket === next) {
        this.webSocket = null;
      }
      this.events.onClose();
      this.scheduleReconnect();
    });
  }

  /** Drop any socket and reconnect immediately with a fresh backoff budget. */
  reopen(): void {
    this.attempt = 0;
    this.clearReconnectTimer();
    const socket = this.webSocket;
    this.webSocket = null;
    if (socket !== null) {
      socket.close();
    }
    this.open();
  }

  /** Stop reconnecting entirely. */
  close(): void {
    this.clearReconnectTimer();
    const socket = this.webSocket;
    this.webSocket = null;
    if (socket !== null) {
      socket.close();
    }
  }

  sendFrame(message: WireMessage): boolean {
    const socket = this.webSocket;
    if (socket === null || socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    socket.send(encodeFrame(message));
    return true;
  }

  private handleMessage(event: MessageEvent): void {
    const data: unknown = event.data;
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
    const delay = backoffDelay(this.attempt, this.timing, this.jitter);
    this.attempt += 1;
    this.reconnectHandle = setTimeout(() => {
      this.reconnectHandle = null;
      this.open();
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
