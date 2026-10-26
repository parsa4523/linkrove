import { UnknownError } from "@livestore/common";
import { EventSequenceNumber } from "@livestore/common/schema";
import type { LiveStoreEvent } from "@livestore/common/schema";
import {
  BackendIdMismatchError,
  IsOfflineError,
  ServerAheadError,
  SyncBackend,
} from "@livestore/common/sync";
// LiveStore `SyncBackend` implementation for the bookmark relay (@bookmark/sync/server).
// Worker-safe: uses the browser/worker WebSocket global only; no Node imports.
//
// Wire loop: `connect` sends `Hello{storeId, clientId, token: payload}` and awaits
// `HelloAck` (caching the server `backendId`; a change from a previously seen
// backendId fails pull/push with `BackendIdMismatchError`). `pull` pages
// `PullRequest`/`PullBatch` until `hasMore` is false and, with `{ live: true }`,
// stays open and re-pulls on `Notify{head}`. `push` sends `PushBatch` and awaits
// `PushAck` (`ServerAheadError` when the server reports the client is behind).
// Dropped sockets are re-established with a jittered exponential backoff (500 ms
// base), reset on success; `isConnected` mirrors the socket state.
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  Latch,
  Option,
  PubSub,
  Queue,
  Ref,
  Schedule,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Cause, Duration, Scope } from "effect";

import { PUSH_REJECT, encodeFrame, parseFrame } from "../protocol/index.ts";
import type {
  ClientToServer,
  HelloAck,
  PullBatch,
  PushAck,
} from "../protocol/index.ts";

export interface BookmarkSyncBackendArgs {
  /** Relay WebSocket endpoint, e.g. `ws://127.0.0.1:49872`. */
  readonly url: string;
}

export type PullCursor = Option.Option<{
  eventSequenceNumber: EventSequenceNumber.Global.Type;
  metadata: Option.Option<string>;
}>;

type PullStreamError = BackendIdMismatchError | IsOfflineError | UnknownError;

type PushError =
  | BackendIdMismatchError
  | IsOfflineError
  | ServerAheadError
  | UnknownError;

/** Base delay for the reconnect backoff (jittered exponentially per attempt). */
export const reconnectSchedule: Schedule.Schedule<Duration.Duration> =
  Schedule.exponential("500 millis").pipe(Schedule.jittered);

const HELLO_TIMEOUT = "10 seconds";
const REQUEST_TIMEOUT = "10 seconds";
const PING_TIMEOUT = "5 seconds";
const PULL_PAGE_TIMEOUT = "30 seconds";

// --- Socket abstraction (browser + worker WebSocket, structurally typed) ---

interface SocketHandlers {
  readonly onClose: (cause: string) => void;
  readonly onMessage: (data: string) => void;
}

interface WireSocket {
  readonly close: () => void;
  readonly send: (data: string) => void;
  readonly setHandlers: (handlers: SocketHandlers) => void;
}

interface BrowserWebSocketLike {
  readonly addEventListener: (
    type: "close" | "error" | "message" | "open",
    listener: (event: Event) => void
  ) => void;
  readonly close: () => void;
  readonly send: (data: string) => void;
}

interface WebSocketGlobal {
  readonly WebSocket: new (url: string) => BrowserWebSocketLike;
}

/** Sends a JSON frame over the socket; failures surface as `UnknownError`. */
const sendFrame = (
  socket: WireSocket,
  frame: ClientToServer
): Effect.Effect<void, UnknownError> =>
  Effect.suspend(() => {
    try {
      socket.send(encodeFrame(frame));
      return Effect.void;
    } catch (error) {
      return Effect.fail(new UnknownError({ cause: error }));
    }
  });

/** Take a frame from a per-connection queue; any failure maps to offline. */
const takeFrame = <A>(
  queue: Queue.Queue<A>,
  timeout: Duration.Input
): Effect.Effect<A, IsOfflineError> =>
  Queue.take(queue).pipe(
    Effect.timeout(timeout),
    Effect.catchDefect((cause) => new IsOfflineError({ cause })),
    Effect.mapError((cause) => new IsOfflineError({ cause }))
  );

/** Opens a browser/worker WebSocket; throws when the WebSocket API is missing. */
const openSocket = (url: string): WireSocket => {
  const ctor = (globalThis as unknown as Partial<WebSocketGlobal>).WebSocket;
  if (typeof ctor !== "function") {
    throw new TypeError("WebSocket API is not available in this environment");
  }
  const socket = new ctor(url);
  // Some WebSocket implementations (e.g. undici) reject `send()` while
  // CONNECTING, so outgoing frames are queued until the socket is open.
  const outgoing: string[] = [];
  let opened = false;
  socket.addEventListener("open", () => {
    opened = true;
    for (const data of outgoing.splice(0)) {
      socket.send(data);
    }
  });
  return {
    close: () => {
      socket.close();
    },
    send: (data) => {
      if (opened) {
        socket.send(data);
        return;
      }
      outgoing.push(data);
    },
    setHandlers: (handlers) => {
      socket.addEventListener("message", (event) => {
        // Only text frames carry sync frames; binary/undefined data is ignored.
        const messageEvent = event as { readonly data?: unknown };
        if (typeof messageEvent.data === "string") {
          handlers.onMessage(messageEvent.data);
        }
      });
      socket.addEventListener("close", () => {
        handlers.onClose("closed");
      });
      socket.addEventListener("error", () => {
        handlers.onClose("error");
      });
    },
  };
};

const openSocketResource = (
  url: string
): Effect.Effect<WireSocket, UnknownError> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(openSocket(url));
    } catch (error) {
      return Effect.fail(new UnknownError({ cause: error }));
    }
  });

// --- Connection state shared by pull/push/ping ---

interface LiveConn {
  readonly backendId: string;
  readonly head: number;
  readonly helloAck: Deferred.Deferred<HelloAck, UnknownError>;
  readonly pongs: Queue.Queue<number>;
  readonly pullBatches: Queue.Queue<PullBatch>;
  readonly pushAcks: Queue.Queue<PushAck>;
  readonly socket: WireSocket;
}

interface ConnSession {
  readonly helloAck: Deferred.Deferred<HelloAck, UnknownError>;
  readonly pongs: Queue.Queue<number>;
  readonly pullBatches: Queue.Queue<PullBatch>;
  readonly pushAcks: Queue.Queue<PushAck>;
}

const makeSession: Effect.Effect<ConnSession, never, Scope.Scope> = Effect.gen(
  function* makeSession() {
    const helloAck = yield* Deferred.make<HelloAck, UnknownError>();
    const pongs = yield* Queue.unbounded<number>();
    const pullBatches = yield* Queue.unbounded<PullBatch>();
    const pushAcks = yield* Queue.unbounded<PushAck>();
    const shutdownQueues = Effect.gen(function* shutdownQueues() {
      yield* Queue.shutdown(pongs);
      yield* Queue.shutdown(pullBatches);
      yield* Queue.shutdown(pushAcks);
    });
    yield* Effect.addFinalizer(() => shutdownQueues);
    return { helloAck, pongs, pullBatches, pushAcks };
  }
);

const makeBackend = ({
  clientId,
  payload,
  storeId,
  url,
}: {
  readonly clientId: string;
  readonly payload: string | undefined;
  readonly storeId: string;
  readonly url: string;
}): Effect.Effect<SyncBackend.SyncBackend<string>, UnknownError, Scope.Scope> =>
  Effect.gen(function* makeBackendInner() {
    const connRef: Ref.Ref<Option.Option<LiveConn>> = yield* Ref.make<
      Option.Option<LiveConn>
    >(Option.none());
    const knownBackendIdRef: Ref.Ref<Option.Option<string>> = yield* Ref.make<
      Option.Option<string>
    >(Option.none());
    const mismatchRef: Ref.Ref<Option.Option<BackendIdMismatchError>> =
      yield* Ref.make<Option.Option<BackendIdMismatchError>>(Option.none());
    const isConnected: SubscriptionRef.SubscriptionRef<boolean> =
      yield* SubscriptionRef.make(false);
    const connectedLatch: Latch.Latch = yield* Latch.make();
    const disconnectLatch: Latch.Latch = yield* Latch.make();
    const notifyHub: PubSub.PubSub<number> = yield* PubSub.unbounded<number>();

    /** Tears down a connection: shuts its queues and resets connectivity state. */
    const dropConn = (conn: LiveConn): Effect.Effect<void> =>
      Effect.gen(function* dropConnEffect() {
        yield* Ref.set(connRef, Option.none());
        yield* Queue.shutdown(conn.pullBatches);
        yield* Queue.shutdown(conn.pushAcks);
        yield* Queue.shutdown(conn.pongs);
        yield* Latch.close(connectedLatch);
        yield* Latch.open(disconnectLatch);
        yield* SubscriptionRef.set(isConnected, false);
      });

    /** Tears down the active connection, if the closing socket is still the active one. */
    const markDisconnected = (socket: WireSocket, cause: string) =>
      Effect.gen(function* markDisconnectedEffect() {
        const current = yield* Ref.get(connRef);
        if (Option.isNone(current) || current.value.socket !== socket) {
          return;
        }
        yield* dropConn(current.value);
        yield* Effect.logWarning(`sync socket dropped: ${cause}`);
      });

    const routeFrame = (session: ConnSession, data: string) =>
      Effect.gen(function* routeFrameInner() {
        const parsed = parseFrame(data);
        if (!parsed.ok) {
          yield* Effect.logWarning(
            `discarding malformed sync frame: ${parsed.error}`
          );
          return;
        }
        const frame = parsed.value;
        switch (frame._tag) {
          case "helloAck": {
            yield* Deferred.done(session.helloAck, Exit.succeed(frame));
            break;
          }
          case "notify": {
            yield* PubSub.publish(notifyHub, frame.head);
            break;
          }
          case "protocolError": {
            yield* Effect.logWarning(`relay protocol error: ${frame.reason}`);
            yield* Deferred.fail(
              session.helloAck,
              new UnknownError({ cause: new Error(frame.reason) })
            );
            break;
          }
          case "pullBatch": {
            yield* Queue.offer(session.pullBatches, frame);
            break;
          }
          case "pushAck": {
            yield* Queue.offer(session.pushAcks, frame);
            break;
          }
          case "syncPong": {
            yield* Queue.offer(session.pongs, frame.t);
            break;
          }
          default: {
            yield* Effect.logWarning(
              `ignoring unexpected sync frame: ${frame._tag}`
            );
          }
        }
      });

    const handshake: Effect.Effect<
      void,
      UnknownError | IsOfflineError,
      Scope.Scope
    > = Effect.gen(function* handshake() {
      // Drop any stale connection before starting over.
      const stale = yield* Ref.get(connRef);
      if (Option.isSome(stale)) {
        yield* dropConn(stale.value);
      }
      yield* Latch.close(disconnectLatch);

      const session = yield* makeSession;
      const socket = yield* Effect.acquireRelease(
        openSocketResource(url),
        (ws) => Effect.sync(() => ws.close())
      );
      // A socket that errors or closes before the HelloAck lands fails the
      // handshake immediately instead of waiting for the hello timeout.
      const failHandshake = (cause: string) =>
        Deferred.fail(
          session.helloAck,
          new UnknownError({ cause: new Error(cause) })
        );
      socket.setHandlers({
        onClose: (cause) => {
          void Effect.runFork(failHandshake(cause));
          void Effect.runFork(markDisconnected(socket, cause));
        },
        onMessage: (data) => {
          void Effect.runFork(routeFrame(session, data));
        },
      });
      // `Hello` is queued by the platform until the socket reaches OPEN.
      yield* sendFrame(socket, {
        _tag: "hello",
        clientId,
        storeId,
        token: payload ?? null,
      });

      const ack = yield* Deferred.await(session.helloAck).pipe(
        Effect.timeout(HELLO_TIMEOUT),
        Effect.mapError((cause) => new IsOfflineError({ cause }))
      );

      const known = yield* Ref.get(knownBackendIdRef);
      if (Option.isSome(known) && known.value !== ack.backendId) {
        yield* Ref.set(
          mismatchRef,
          Option.some(
            new BackendIdMismatchError({
              expected: known.value,
              received: ack.backendId,
            })
          )
        );
        yield* Effect.logWarning(
          `relay backendId changed: expected ${known.value}, received ${ack.backendId}`
        );
      }

      const conn: LiveConn = {
        backendId: ack.backendId,
        head: ack.head,
        helloAck: session.helloAck,
        pongs: session.pongs,
        pullBatches: session.pullBatches,
        pushAcks: session.pushAcks,
        socket,
      };
      yield* Ref.set(knownBackendIdRef, Option.some(ack.backendId));
      yield* Ref.set(connRef, Option.some(conn));
      yield* SubscriptionRef.set(isConnected, true);
      yield* Latch.open(connectedLatch);
    });

    // Reconnect supervisor: keeps retrying the handshake with backoff, resetting
    // the schedule on success, and re-arming whenever the active socket drops.
    const supervise: Effect.Effect<
      void,
      UnknownError | IsOfflineError,
      Scope.Scope
    > = Effect.gen(function* supervise() {
      while (true) {
        yield* handshake.pipe(Effect.retry(reconnectSchedule));
        yield* disconnectLatch.await;
      }
    });

    const connect: Effect.Effect<
      void,
      IsOfflineError | UnknownError,
      Scope.Scope
    > = Effect.gen(function* connect() {
      yield* supervise.pipe(Effect.forkScoped);
      // Resolve once the first handshake lands; if the relay is unreachable the
      // supervisor keeps retrying and this simply suspends until it is.
      yield* connectedLatch.await;
    });

    const takeConn = (live: boolean): Effect.Effect<LiveConn, IsOfflineError> =>
      Effect.gen(function* takeConnEffect() {
        const current = yield* Ref.get(connRef);
        if (Option.isSome(current)) {
          return current.value;
        }
        if (!live) {
          return yield* new IsOfflineError({
            cause: new Error("sync socket is not connected"),
          });
        }
        yield* connectedLatch.await;
        const reconnected = yield* Ref.get(connRef);
        if (Option.isSome(reconnected)) {
          return reconnected.value;
        }
        return yield* new IsOfflineError({
          cause: new Error("sync socket lost while reconnecting"),
        });
      });

    const failIfMismatch: Effect.Effect<void, BackendIdMismatchError> =
      Effect.gen(function* failIfMismatch() {
        const mismatch = yield* Ref.get(mismatchRef);
        if (Option.isSome(mismatch)) {
          return yield* mismatch.value;
        }
      });

    const push = (
      batch: readonly LiveStoreEvent.Global.Encoded[]
    ): Effect.Effect<void, PushError> =>
      Effect.gen(function* pushEffect() {
        const first = batch.at(0);
        if (first === undefined) {
          return yield* new UnknownError({
            cause: new Error("refusing to push an empty batch"),
          });
        }
        yield* failIfMismatch;
        const conn = yield* takeConn(false);
        yield* sendFrame(conn.socket, {
          _tag: "pushBatch",
          events: batch.map((eventEncoded) => ({ ...eventEncoded })),
        });
        const ack = yield* takeFrame(conn.pushAcks, REQUEST_TIMEOUT);
        if (ack.backendId !== conn.backendId) {
          return yield* new BackendIdMismatchError({
            expected: conn.backendId,
            received: ack.backendId,
          });
        }
        if (ack.ok) {
          return;
        }
        if (ack.reason === PUSH_REJECT.ahead) {
          return yield* new ServerAheadError({
            minimumExpectedNum: EventSequenceNumber.Global.make(ack.head + 1),
            providedNum: EventSequenceNumber.Global.make(first.seqNum),
          });
        }
        return yield* new UnknownError({
          cause: new Error(`push rejected: ${ack.reason ?? "unknown reason"}`),
        });
      });

    const pullLoop = (
      queue: Queue.Queue<
        SyncBackend.PullResItem<string>,
        PullStreamError | Cause.Done
      >,
      start: number,
      live: boolean,
      notifySub: PubSub.Subscription<number> | undefined
    ): Effect.Effect<void, PullStreamError> =>
      Effect.gen(function* pullLoopEffect() {
        let cursor = start;
        while (true) {
          yield* failIfMismatch;
          const conn = yield* takeConn(live);
          const failed = yield* sendFrame(conn.socket, {
            _tag: "pullRequest",
            cursor,
          }).pipe(
            Effect.mapError((cause) => new IsOfflineError({ cause })),
            Effect.flip,
            Effect.option
          );
          if (Option.isSome(failed)) {
            if (!live) {
              yield* Queue.fail(queue, failed.value);
              return;
            }
            // Live: brief pause, then wait for the reconnect at the top of the loop.
            yield* Effect.sleep("250 millis");
            continue;
          }
          const batch = yield* takeFrame(conn.pullBatches, PULL_PAGE_TIMEOUT);
          const last = batch.events.at(-1);
          if (last !== undefined) {
            cursor = last.seqNum;
          }
          yield* Queue.offer(queue, {
            batch: batch.events.map((eventEncoded) => ({
              eventEncoded: {
                ...eventEncoded,
                parentSeqNum: EventSequenceNumber.Global.make(
                  eventEncoded.parentSeqNum
                ),
                seqNum: EventSequenceNumber.Global.make(eventEncoded.seqNum),
              },
              metadata: Option.none(),
            })),
            pageInfo: batch.hasMore
              ? SyncBackend.pageInfoMoreUnknown
              : SyncBackend.pageInfoNoMore,
          });
          if (batch.hasMore) {
            continue;
          }
          if (notifySub === undefined) {
            yield* Queue.end(queue);
            return;
          }
          // Live: suspend until the relay announces a new head, then re-pull.
          yield* PubSub.take(notifySub);
        }
      });

    const pull = (
      cursor: PullCursor,
      options?: { readonly live?: boolean }
    ) => {
      const live = options?.live === true;
      const start = Option.match(cursor, {
        onNone: () => 0,
        onSome: (value) => value.eventSequenceNumber,
      });
      return Stream.scoped(
        Stream.fromEffect(
          Effect.gen(function* pullEffect() {
            const queue = yield* Effect.acquireRelease(
              Queue.unbounded<
                SyncBackend.PullResItem<string>,
                PullStreamError | Cause.Done
              >(),
              Queue.shutdown
            );
            const notifySub: PubSub.Subscription<number> | undefined = live
              ? yield* PubSub.subscribe(notifyHub)
              : undefined;
            const fiber = yield* pullLoop(queue, start, live, notifySub).pipe(
              Effect.catch((error) => Queue.fail(queue, error)),
              Effect.forkScoped
            );
            yield* Effect.addFinalizer(() => Fiber.interrupt(fiber));
            return Stream.fromQueue(queue);
          })
        )
      ).pipe(Stream.flatten);
    };

    const ping: Effect.Effect<
      void,
      IsOfflineError | UnknownError | Cause.TimeoutError
    > = Effect.gen(function* ping() {
      const conn = yield* takeConn(false);
      const t = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
      yield* sendFrame(conn.socket, { _tag: "syncPing", t });
      const echoed = yield* Queue.take(conn.pongs).pipe(
        Effect.mapError((cause) => new UnknownError({ cause })),
        Effect.timeout(PING_TIMEOUT)
      );
      if (echoed !== t) {
        yield* Effect.logWarning(
          `stale syncPong: sent ${t}, received ${echoed}`
        );
      }
    });

    return SyncBackend.of({
      connect,
      isConnected,
      metadata: {
        description: "Bookmark relay WebSocket sync backend",
        name: "@bookmark/sync-client",
      },
      ping,
      pull,
      push,
      supports: { pullLive: true, pullPageInfoKnown: true },
    });
  });

/** Constructor for the bookmark relay sync backend (`SyncBackendConstructor<string>`). */
export const makeBookmarkSyncBackend =
  (args: BookmarkSyncBackendArgs): SyncBackend.SyncBackendConstructor<string> =>
  ({ clientId, payload, storeId }) =>
    makeBackend({
      clientId,
      payload: typeof payload === "string" ? payload : undefined,
      storeId,
      url: args.url,
    });
