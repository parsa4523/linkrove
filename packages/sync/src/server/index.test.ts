import type { UnknownError } from "@livestore/common";
import { EventSequenceNumber } from "@livestore/common/schema";
import type { LiveStoreEvent } from "@livestore/common/schema";
import type { SyncBackend } from "@livestore/common/sync";
import BetterSqlite3 from "better-sqlite3";
import { Effect, Option, Ref } from "effect";
import type { Scope } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { makeBookmarkSyncBackend } from "../client/index.ts";
import { encodeFrame, parseFrame, PUSH_REJECT } from "../protocol/index.ts";
import type { SyncFrame } from "../protocol/index.ts";
import {
  ensureStoreTable,
  eventlogTable,
  makeSyncServer,
  sqliteDriverFromBetterSqlite3,
} from "./index.ts";
import type { SyncServerInstance } from "./index.ts";

const makeEvent = (seqNum: number): LiveStoreEvent.Global.Encoded => ({
  args: { id: `n${seqNum}`, text: "Example" },
  clientId: "client-1",
  name: "bookmarkUpserted-v1",
  parentSeqNum: EventSequenceNumber.Global.make(Math.max(seqNum - 1, 0)),
  seqNum: EventSequenceNumber.Global.make(seqNum),
  sessionId: "session-1",
});

interface RawSocket {
  readonly close: () => void;
  readonly sendFrame: (frame: SyncFrame) => void;
  readonly waitFor: (
    predicate: (frame: SyncFrame) => boolean,
    timeoutMs?: number
  ) => Effect.Effect<SyncFrame, Error>;
}

interface Waiter {
  readonly predicate: (frame: SyncFrame) => boolean;
  readonly onFrame: (frame: SyncFrame) => void;
}

const openRawSocket = (port: number): Effect.Effect<RawSocket, Error> =>
  Effect.callback((resume) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const pending: SyncFrame[] = [];
    const waiters: Waiter[] = [];

    socket.on("message", (data) => {
      const parsed = parseFrame(data.toString());
      if (!parsed.ok) {
        return;
      }
      const index = waiters.findIndex((waiter) =>
        waiter.predicate(parsed.value)
      );
      if (index !== -1) {
        const waiter = waiters[index];
        waiters.splice(index, 1);
        if (waiter !== undefined) {
          waiter.onFrame(parsed.value);
        }
        return;
      }
      pending.push(parsed.value);
    });

    socket.on("open", () => {
      resume(
        Effect.succeed({
          close: () => {
            socket.close();
          },
          sendFrame: (frame) => {
            socket.send(encodeFrame(frame));
          },
          waitFor: (predicate, timeoutMs = 3000) =>
            Effect.gen(function* waitFor() {
              const existing = pending.findIndex(predicate);
              if (existing !== -1) {
                const frame = pending[existing];
                pending.splice(existing, 1);
                if (frame !== undefined) {
                  return frame;
                }
              }
              return yield* Effect.callback<SyncFrame, Error>((frameResume) => {
                const waiter: Waiter = {
                  onFrame: (frame) => {
                    frameResume(Effect.succeed(frame));
                  },
                  predicate,
                };
                waiters.push(waiter);
                return Effect.sync(() => {
                  const position = waiters.indexOf(waiter);
                  if (position !== -1) {
                    waiters.splice(position, 1);
                  }
                });
              }).pipe(
                Effect.timeout(`${timeoutMs} millis`),
                Effect.mapError(
                  () => new Error("waitFor: timed out waiting for sync frame")
                )
              );
            }),
        })
      );
    });

    socket.on("error", (error) => {
      resume(
        Effect.fail(error instanceof Error ? error : new Error(String(error)))
      );
    });
  });

const makeTestBackend = (
  url: string,
  clientId: string
): Effect.Effect<SyncBackend.SyncBackend<string>, UnknownError, Scope.Scope> =>
  makeBookmarkSyncBackend({ url })({
    clientId,
    payload: undefined,
    storeId: "store-a",
  }) as Effect.Effect<
    SyncBackend.SyncBackend<string>,
    UnknownError,
    Scope.Scope
  >;

const startServer = (
  db: BetterSqlite3.Database,
  getToken?: (hello: { token: null | string }) => boolean
): Promise<SyncServerInstance> =>
  Effect.runPromise(
    makeSyncServer({
      db: sqliteDriverFromBetterSqlite3(db),
      getToken: getToken ?? (() => true),
      port: 0,
    })
  );

const helloAndAck = (socket: RawSocket, storeId: string) =>
  Effect.runPromise(
    Effect.gen(function* helloAndAckInner() {
      socket.sendFrame({
        _tag: "hello",
        clientId: "raw-client",
        storeId,
        token: "pair-token",
      });
      return yield* socket.waitFor(
        (frame) => frame._tag === "helloAck" || frame._tag === "protocolError"
      );
    })
  );

const readLogSeqNums = (
  db: BetterSqlite3.Database,
  storeId: string
): number[] => {
  const rows = db
    .prepare(
      `SELECT seq_num FROM ${eventlogTable(storeId)} ORDER BY seq_num ASC`
    )
    .all() as { seq_num: number }[];
  return rows.map((row) => row.seq_num);
};

describe("sync server", () => {
  describe("push validation", () => {
    it("accepts a valid ascending batch and bumps head", async () => {
      const db = new BetterSqlite3(":memory:");
      const server = await startServer(db);
      try {
        const socket = await Effect.runPromise(openRawSocket(server.port ?? 0));
        const ack = await helloAndAck(socket, "store-a");
        expect(ack._tag).toBe("helloAck");
        if (ack._tag !== "helloAck") {
          return;
        }
        expect(ack.head).toBe(0);

        socket.sendFrame({
          _tag: "pushBatch",
          events: [makeEvent(1), makeEvent(2), makeEvent(3)],
        });
        const pushAck = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pushAck")
        );
        expect(pushAck).toEqual({
          _tag: "pushAck",
          backendId: ack.backendId,
          head: 3,
          ok: true,
          reason: null,
        });

        const notify = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "notify")
        );
        expect(notify).toEqual({ _tag: "notify", head: 3 });
        expect(readLogSeqNums(db, "store-a")).toEqual([1, 2, 3]);
        socket.close();
      } finally {
        await Effect.runPromise(server.close);
      }
    });

    it("rejects stale (seqNum <= head) and non-ascending batches", async () => {
      const db = new BetterSqlite3(":memory:");
      const server = await startServer(db);
      try {
        const socket = await Effect.runPromise(openRawSocket(server.port ?? 0));
        const ack = await helloAndAck(socket, "store-a");
        if (ack._tag !== "helloAck") {
          throw new Error("expected helloAck");
        }

        socket.sendFrame({
          _tag: "pushBatch",
          events: [makeEvent(0)],
        });
        const stale = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pushAck")
        );
        expect(stale).toEqual({
          _tag: "pushAck",
          backendId: ack.backendId,
          head: 0,
          ok: false,
          reason: PUSH_REJECT.ahead,
        });

        socket.sendFrame({
          _tag: "pushBatch",
          events: [makeEvent(5), makeEvent(3)],
        });
        const nonAscending = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pushAck")
        );
        expect(nonAscending).toEqual({
          _tag: "pushAck",
          backendId: ack.backendId,
          head: 0,
          ok: false,
          reason: PUSH_REJECT.nonAscending,
        });

        // Nothing was written by the rejected batches; a clean batch still works.
        socket.sendFrame({ _tag: "pushBatch", events: [makeEvent(1)] });
        const accepted = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pushAck")
        );
        expect(accepted).toEqual({
          _tag: "pushAck",
          backendId: ack.backendId,
          head: 1,
          ok: true,
          reason: null,
        });
        expect(readLogSeqNums(db, "store-a")).toEqual([1]);
        socket.close();
      } finally {
        await Effect.runPromise(server.close);
      }
    });

    it("serializes concurrent pushes into a strict gapless log", async () => {
      const db = new BetterSqlite3(":memory:");
      const server = await startServer(db);
      try {
        const url = `ws://127.0.0.1:${server.port}`;
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* runConcurrentPushes() {
              const backendA = yield* makeTestBackend(url, "client-a");
              const backendB = yield* makeTestBackend(url, "client-b");
              yield* backendA.connect;
              yield* backendB.connect;

              // Shared view of the relay head; each fiber always attempts
              // head + 1 (the LiveStore push algorithm), so contended pushes
              // are rejected as `ahead` and retried against the new head.
              const headRef = yield* Ref.make(0);
              const pushNext = (backend: typeof backendA) =>
                Effect.gen(function* pushNextFiber() {
                  for (let index = 0; index < 10; index += 1) {
                    let attempts = 0;
                    while (true) {
                      attempts += 1;
                      if (attempts > 300) {
                        return yield* Effect.die(
                          new Error("too many push retries")
                        );
                      }
                      const seqNum = (yield* Ref.get(headRef)) + 1;
                      const failure = yield* backend
                        .push([makeEvent(seqNum)])
                        .pipe(Effect.flip, Effect.option);
                      if (Option.isNone(failure)) {
                        yield* Ref.update(headRef, (head) =>
                          Math.max(head, seqNum)
                        );
                        break;
                      }
                      const pushError = failure.value;
                      if (pushError._tag !== "ServerAheadError") {
                        return yield* pushError;
                      }
                      yield* Ref.update(headRef, (head) =>
                        Math.max(head, pushError.minimumExpectedNum - 1)
                      );
                      yield* Effect.sleep("5 millis");
                    }
                  }
                });

              yield* Effect.all([pushNext(backendA), pushNext(backendB)], {
                concurrency: 2,
                discard: true,
              });
            })
          )
        );

        expect(readLogSeqNums(db, "store-a")).toEqual(
          Array.from({ length: 20 }, (_, index) => index + 1)
        );
        const headRow = db
          .prepare(
            "SELECT value FROM sync_meta WHERE key = 'head' AND store_id = 'store-a'"
          )
          .get() as { value: string };
        expect(headRow.value).toBe("20");
      } finally {
        await Effect.runPromise(server.close);
      }
    }, 30_000);

    it("broadcasts notify to every socket of the store", async () => {
      const db = new BetterSqlite3(":memory:");
      const server = await startServer(db);
      try {
        const sender = await Effect.runPromise(openRawSocket(server.port ?? 0));
        const listener = await Effect.runPromise(
          openRawSocket(server.port ?? 0)
        );
        const senderAck = await helloAndAck(sender, "store-a");
        await helloAndAck(listener, "store-a");
        if (senderAck._tag !== "helloAck") {
          throw new Error("expected helloAck");
        }

        sender.sendFrame({ _tag: "pushBatch", events: [makeEvent(1)] });
        const senderNotify = await Effect.runPromise(
          sender.waitFor((frame) => frame._tag === "notify")
        );
        const listenerNotify = await Effect.runPromise(
          listener.waitFor((frame) => frame._tag === "notify")
        );
        expect(senderNotify).toEqual({ _tag: "notify", head: 1 });
        expect(listenerNotify).toEqual({ _tag: "notify", head: 1 });
        sender.close();
        listener.close();
      } finally {
        await Effect.runPromise(server.close);
      }
    });
  });

  describe("pulls", () => {
    it("pages large logs with LIMIT 500 and hasMore", async () => {
      const db = new BetterSqlite3(":memory:");
      const server = await startServer(db);
      try {
        ensureStoreTable(sqliteDriverFromBetterSqlite3(db), "store-a");
        const insert = db.prepare(
          `INSERT INTO ${eventlogTable("store-a")}
           (args, client_id, name, parent_seq_num, seq_num, session_id)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        const insertAll = db.transaction(() => {
          for (let seqNum = 1; seqNum <= 1200; seqNum += 1) {
            const event = makeEvent(seqNum);
            insert.run(
              JSON.stringify(event.args),
              event.clientId,
              event.name,
              event.parentSeqNum,
              event.seqNum,
              event.sessionId
            );
          }
        });
        insertAll();

        const socket = await Effect.runPromise(openRawSocket(server.port ?? 0));
        await helloAndAck(socket, "store-a");

        socket.sendFrame({ _tag: "pullRequest", cursor: null });
        const page1 = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pullBatch")
        );
        if (page1._tag !== "pullBatch") {
          throw new Error("expected pullBatch");
        }
        expect(page1.events).toHaveLength(500);
        expect(page1.hasMore).toBe(true);
        expect(page1.events[0]?.seqNum).toBe(1);
        expect(page1.events.at(-1)?.seqNum).toBe(500);

        socket.sendFrame({ _tag: "pullRequest", cursor: 500 });
        const page2 = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pullBatch")
        );
        if (page2._tag !== "pullBatch") {
          throw new Error("expected pullBatch");
        }
        expect(page2.events).toHaveLength(500);
        expect(page2.hasMore).toBe(true);
        expect(page2.events[0]?.seqNum).toBe(501);

        socket.sendFrame({ _tag: "pullRequest", cursor: 1000 });
        const page3 = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pullBatch")
        );
        if (page3._tag !== "pullBatch") {
          throw new Error("expected pullBatch");
        }
        expect(page3.events).toHaveLength(200);
        expect(page3.hasMore).toBe(false);
        expect(page3.events.at(-1)?.seqNum).toBe(1200);

        // An empty tail pull yields an empty batch without hasMore.
        socket.sendFrame({ _tag: "pullRequest", cursor: 1200 });
        const page4 = await Effect.runPromise(
          socket.waitFor((frame) => frame._tag === "pullBatch")
        );
        if (page4._tag !== "pullBatch") {
          throw new Error("expected pullBatch");
        }
        expect(page4.events).toEqual([]);
        expect(page4.hasMore).toBe(false);
        socket.close();
      } finally {
        await Effect.runPromise(server.close);
      }
    });
  });

  describe("backendId and auth", () => {
    let sharedDb: BetterSqlite3.Database | undefined;
    let firstServer: SyncServerInstance | undefined;
    let firstBackendId: string | undefined;

    beforeAll(async () => {
      sharedDb = new BetterSqlite3(":memory:");
      firstServer = await startServer(sharedDb);
      const socket = await Effect.runPromise(
        openRawSocket(firstServer.port ?? 0)
      );
      const ack = await helloAndAck(socket, "store-a");
      if (ack._tag !== "helloAck") {
        throw new Error("expected helloAck");
      }
      firstBackendId = ack.backendId;
      socket.close();
    });

    afterAll(async () => {
      if (firstServer !== undefined) {
        await Effect.runPromise(firstServer.close);
      }
    });

    it("hands out a per-store crypto UUID in HelloAck", () => {
      expect(firstBackendId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
      );
    });

    it("keeps the same backendId across a server restart on the same db", async () => {
      if (
        sharedDb === undefined ||
        firstBackendId === undefined ||
        firstServer === undefined
      ) {
        throw new Error("missing fixtures");
      }
      await Effect.runPromise(firstServer.close);
      const restarted = await startServer(sharedDb);
      try {
        const socket = await Effect.runPromise(
          openRawSocket(restarted.port ?? 0)
        );
        const ack = await helloAndAck(socket, "store-a");
        if (ack._tag !== "helloAck") {
          throw new Error("expected helloAck");
        }
        expect(ack.backendId).toBe(firstBackendId);
        socket.close();
        // A different store gets its own backendId (one hello per socket).
        const otherSocket = await Effect.runPromise(
          openRawSocket(restarted.port ?? 0)
        );
        const otherStore = await helloAndAck(otherSocket, "store-b");
        if (otherStore._tag !== "helloAck") {
          throw new Error("expected helloAck");
        }
        expect(otherStore.backendId).not.toBe(firstBackendId);
        otherSocket.close();
      } finally {
        await Effect.runPromise(restarted.close);
      }
    });

    it("rejects sockets whose token fails the pairing check", async () => {
      const db = new BetterSqlite3(":memory:");
      const server = await startServer(db, () => false);
      try {
        const socket = await Effect.runPromise(openRawSocket(server.port ?? 0));
        const frame = await helloAndAck(socket, "store-a");
        expect(frame).toEqual({
          _tag: "protocolError",
          reason: "auth-rejected",
        });
        socket.close();
      } finally {
        await Effect.runPromise(server.close);
      }
    });
  });
});
