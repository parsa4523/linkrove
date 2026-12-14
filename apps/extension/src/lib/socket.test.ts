import { PROTOCOL_VERSION } from "@bookmark/extension-protocol";
import type { WireMessage } from "@bookmark/extension-protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReconnectingSocket } from "./socket.ts";
import type { MessageEventLike, WebSocketLike } from "./socket.ts";

const READY_CONNECTING = 0;
const READY_OPEN = 1;
const READY_CLOSING = 2;
const READY_CLOSED = 3;

interface FakeWebSocket extends WebSocketLike {
  closeCalled: boolean;
  emitClose: () => void;
  emitMessage: (data: unknown) => void;
  emitOpen: () => void;
  readyState: number;
  sent: string[];
  throwOnSend: boolean;
}

const createFakeWebSocket = (): FakeWebSocket => {
  const openListeners: (() => void)[] = [];
  const closeListeners: (() => void)[] = [];
  const messageListeners: ((event: MessageEventLike) => void)[] = [];

  const socket: FakeWebSocket = {
    addEventListener: (
      type: "close" | "message" | "open",
      listener: ((event: MessageEventLike) => void) | (() => void)
    ): void => {
      if (type === "open") {
        openListeners.push(listener as () => void);
      } else if (type === "close") {
        closeListeners.push(listener as () => void);
      } else {
        messageListeners.push(listener as (event: MessageEventLike) => void);
      }
    },
    close: (): void => {
      socket.closeCalled = true;
      socket.readyState = READY_CLOSING;
    },
    closeCalled: false,
    emitClose: (): void => {
      socket.readyState = READY_CLOSED;
      for (const listener of closeListeners) {
        listener();
      }
    },
    emitMessage: (data: unknown): void => {
      for (const listener of messageListeners) {
        listener({ data });
      }
    },
    emitOpen: (): void => {
      socket.readyState = READY_OPEN;
      for (const listener of openListeners) {
        listener();
      }
    },
    readyState: READY_CONNECTING,
    send: (data: string): void => {
      if (socket.throwOnSend) {
        throw new Error("send failed");
      }
      socket.sent.push(data);
    },
    sent: [],
    throwOnSend: false,
  };
  return socket;
};

describe("ReconnectingSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("transitions state accurately across CONNECTING, OPEN, CLOSING, and CLOSED", () => {
    const sockets: FakeWebSocket[] = [];
    const client = new ReconnectingSocket({
      createWebSocket: () => {
        const ws = createFakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      events: {
        onClose: vi.fn(),
        onConnecting: vi.fn(),
        onFrame: vi.fn(),
        onOpen: vi.fn(),
      },
      jitter: () => 0,
      timing: { baseDelayMs: 1000, maxDelayMs: 5000 },
      url: "ws://127.0.0.1:49871",
    });

    expect(client.state).toBe("closed");

    client.open();
    expect(client.state).toBe("connecting");

    const [ws] = sockets;
    expect(ws).toBeDefined();
    ws?.emitOpen();
    expect(client.state).toBe("open");

    if (ws !== undefined) {
      ws.readyState = READY_CLOSING;
    }
    expect(client.state).toBe("closed");

    ws?.emitClose();
    expect(client.state).toBe("closed");
  });

  it("ignores stale close/open/message events from replaced sockets after reopen()", () => {
    const sockets: FakeWebSocket[] = [];
    const onClose = vi.fn();
    const onOpen = vi.fn();
    const onFrame = vi.fn<(message: WireMessage) => void>();

    const client = new ReconnectingSocket({
      createWebSocket: () => {
        const ws = createFakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      events: { onClose, onFrame, onOpen },
      jitter: () => 0,
      timing: { baseDelayMs: 1000, maxDelayMs: 5000 },
      url: "ws://127.0.0.1:49871",
    });

    client.open();
    const [first] = sockets;
    first?.emitOpen();
    expect(onOpen).toHaveBeenCalledTimes(1);

    client.reopen();
    expect(sockets).toHaveLength(2);
    const [, second] = sockets;
    second?.emitOpen();
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(client.state).toBe("open");

    // Stale close and message on first socket must not tear down second socket or schedule reconnects.
    first?.emitClose();
    first?.emitMessage(
      JSON.stringify({ _tag: "pong", t: 1, v: PROTOCOL_VERSION })
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(onFrame).not.toHaveBeenCalled();
    expect(client.state).toBe("open");

    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(2);
  });

  it("stops all future reconnects after close() even when a close event fires later", () => {
    const sockets: FakeWebSocket[] = [];
    const onClose = vi.fn();

    const client = new ReconnectingSocket({
      createWebSocket: () => {
        const ws = createFakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      events: { onClose, onFrame: vi.fn(), onOpen: vi.fn() },
      jitter: () => 0,
      timing: { baseDelayMs: 1000, maxDelayMs: 5000 },
      url: "ws://127.0.0.1:49871",
    });

    client.open();
    const [first] = sockets;
    first?.emitClose();
    expect(onClose).toHaveBeenCalledTimes(1);

    // Reconnect timer is pending; calling close() must cancel it permanently.
    client.close();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);

    // Opening again later and closing before the socket finishes closing must also not reconnect.
    client.open();
    expect(sockets).toHaveLength(2);
    const [, second] = sockets;
    client.close();
    second?.emitClose();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
  });

  it("deduplicates reconnect timers and recovers cleanly when WebSocket constructor throws", () => {
    const sockets: FakeWebSocket[] = [];
    let shouldThrow = true;
    const onClose = vi.fn();

    const client = new ReconnectingSocket({
      createWebSocket: () => {
        if (shouldThrow) {
          throw new Error("ECONNREFUSED");
        }
        const ws = createFakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      events: { onClose, onFrame: vi.fn(), onOpen: vi.fn() },
      jitter: () => 0,
      timing: { baseDelayMs: 1000, maxDelayMs: 5000 },
      url: "ws://127.0.0.1:49871",
    });

    client.open();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    // Calling open() again while failing must replace the pending timer instead of stacking a second one.
    client.open();
    expect(vi.getTimerCount()).toBe(1);

    shouldThrow = false;
    vi.advanceTimersByTime(5000);
    expect(sockets).toHaveLength(1);
    expect(client.state).toBe("connecting");
  });

  it("returns false from sendFrame when socket is not open or send throws", () => {
    const sockets: FakeWebSocket[] = [];
    const client = new ReconnectingSocket({
      createWebSocket: () => {
        const ws = createFakeWebSocket();
        sockets.push(ws);
        return ws;
      },
      events: { onClose: vi.fn(), onFrame: vi.fn(), onOpen: vi.fn() },
      jitter: () => 0,
      timing: { baseDelayMs: 1000, maxDelayMs: 5000 },
      url: "ws://127.0.0.1:49871",
    });

    const ping: WireMessage = { _tag: "ping", t: 123, v: PROTOCOL_VERSION };
    expect(client.sendFrame(ping)).toBe(false);

    client.open();
    expect(client.sendFrame(ping)).toBe(false);

    const [ws] = sockets;
    ws?.emitOpen();
    expect(client.sendFrame(ping)).toBe(true);
    expect(ws?.sent).toHaveLength(1);

    if (ws !== undefined) {
      ws.throwOnSend = true;
    }
    expect(client.sendFrame(ping)).toBe(false);
  });
});
