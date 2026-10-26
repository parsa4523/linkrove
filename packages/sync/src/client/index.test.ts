import { expect, it } from "@effect/vitest";
import type { UnknownError } from "@livestore/common";
import { EventSequenceNumber } from "@livestore/common/schema";
import type { LiveStoreEvent } from "@livestore/common/schema";
import type { SyncBackend } from "@livestore/common/sync";
import BetterSqlite3 from "better-sqlite3";
import {
  Effect,
  Exit,
  Fiber,
  Option,
  Schedule,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Scope } from "effect";

import {
  makeSyncServer,
  sqliteDriverFromBetterSqlite3,
} from "../server/index.ts";
import { makeBookmarkSyncBackend } from "./index.ts";

const makeEvent = (seqNum: number): LiveStoreEvent.Global.Encoded => ({
  args: { id: `n${seqNum}`, text: "Example" },
  clientId: "client-1",
  name: "bookmarkUpserted-v1",
  parentSeqNum: EventSequenceNumber.Global.make(Math.max(seqNum - 1, 0)),
  seqNum: EventSequenceNumber.Global.make(seqNum),
  sessionId: "session-1",
});

const startServer = (db: BetterSqlite3.Database, port?: number) =>
  makeSyncServer({
    db: sqliteDriverFromBetterSqlite3(db),
    getToken: () => true,
    port: port ?? 0,
  });

/** Start a server on a fixed port, retrying briefly while the old bind lingers. */
const startServerOnPort = (db: BetterSqlite3.Database, port: number) =>
  startServer(db, port).pipe(Effect.retry(Schedule.spaced("100 millis")));

const makeBackend = (url: string, storeId = "store-a", clientId = "client-1") =>
  makeBookmarkSyncBackend({ url })({
    clientId,
    payload: "pair-token",
    storeId,
  }) as Effect.Effect<
    SyncBackend.SyncBackend<string>,
    UnknownError,
    Scope.Scope
  >;

const waitConnected = (backend: SyncBackend.SyncBackend<string>) =>
  Effect.gen(function* waitConnectedInner() {
    if (yield* SubscriptionRef.get(backend.isConnected)) {
      return;
    }
    yield* SubscriptionRef.changes(backend.isConnected).pipe(
      Stream.filter(Boolean),
      Stream.take(1),
      Stream.runDrain,
      Effect.timeout("10 seconds")
    );
  });

const waitDisconnected = (backend: SyncBackend.SyncBackend<string>) =>
  Effect.gen(function* waitDisconnectedInner() {
    if (!(yield* SubscriptionRef.get(backend.isConnected))) {
      return;
    }
    yield* SubscriptionRef.changes(backend.isConnected).pipe(
      Stream.filter((value) => value === false),
      Stream.take(1),
      Stream.runDrain,
      Effect.timeout("10 seconds")
    );
  });

const seqNums = (items: readonly SyncBackend.PullResItem<string>[]): number[] =>
  items.flatMap((item) => item.batch.map((entry) => entry.eventEncoded.seqNum));

it.effect("push fails with IsOfflineError when the socket is down", () =>
  Effect.gen(function* testGen0() {
    const backend = yield* makeBackend("ws://127.0.0.1:1");
    const error = yield* backend.push([makeEvent(1)]).pipe(Effect.flip);
    expect(error._tag).toBe("IsOfflineError");
  })
);

it.effect("ping fails with IsOfflineError when the socket is down", () =>
  Effect.gen(function* testGen1() {
    const backend = yield* makeBackend("ws://127.0.0.1:1");
    const error = yield* backend.ping.pipe(Effect.flip);
    expect(error._tag).toBe("IsOfflineError");
  })
);

it.effect("pull fails fast with IsOfflineError when the socket is down", () =>
  Effect.gen(function* testGen2() {
    const backend = yield* makeBackend("ws://127.0.0.1:1");
    const error = yield* backend
      .pull(Option.none())
      .pipe(Stream.runCollect, Effect.flip);
    expect(error._tag).toBe("IsOfflineError");
  })
);

it.live(
  "pushes from one client and pulls the same events, in order, from another",
  () =>
    Effect.gen(function* testGen3() {
      const db = new BetterSqlite3(":memory:");
      const server = yield* startServer(db);
      const url = `ws://127.0.0.1:${server.port}`;
      const sender = yield* makeBackend(url, "store-a", "client-a");
      const receiver = yield* makeBackend(url, "store-a", "client-b");
      yield* sender.connect;
      yield* receiver.connect;
      expect(yield* SubscriptionRef.get(sender.isConnected)).toBe(true);

      yield* sender.push([makeEvent(1), makeEvent(2)]);

      const items = yield* receiver
        .pull(Option.none())
        .pipe(Stream.runCollect, Effect.timeout("10 seconds"));
      expect(items).toHaveLength(1);
      expect(seqNums(items)).toEqual([1, 2]);
      expect(items[0]?.pageInfo._tag).toBe("NoMore");
      const firstEntry = items[0]?.batch[0];
      if (firstEntry === undefined) {
        throw new Error("expected a pull item with events");
      } else {
        expect(Option.isNone(firstEntry.metadata)).toBe(true);
        expect(firstEntry.eventEncoded.name).toBe("bookmarkUpserted-v1");
      }

      // Incremental pull from a cursor only returns newer events.
      const incremental = yield* receiver
        .pull(
          Option.some({
            eventSequenceNumber: EventSequenceNumber.Global.make(1),
            metadata: Option.none(),
          })
        )
        .pipe(Stream.runCollect, Effect.timeout("10 seconds"));
      expect(seqNums(incremental)).toEqual([2]);

      // An empty log pull yields a single empty page.
      const other = yield* makeBackend(url, "store-b", "client-a");
      yield* other.connect;
      const empty = yield* other
        .pull(Option.none())
        .pipe(Stream.runCollect, Effect.timeout("10 seconds"));
      expect(empty).toHaveLength(1);
      expect(empty[0]?.batch).toEqual([]);

      yield* server.close;
    }),
  30_000
);

it.live(
  "delivers pushed events to a live pull via notify",
  () =>
    Effect.gen(function* testGen4() {
      const db = new BetterSqlite3(":memory:");
      const server = yield* startServer(db);
      const url = `ws://127.0.0.1:${server.port}`;
      const sender = yield* makeBackend(url, "store-a", "client-a");
      const receiver = yield* makeBackend(url, "store-a", "client-b");
      yield* sender.connect;
      yield* receiver.connect;

      // Start the live pull on an empty log: the first item is the empty initial
      // page, the second arrives notify-driven once the push lands.
      const collected = yield* receiver
        .pull(Option.none(), { live: true })
        .pipe(
          Stream.take(2),
          Stream.runCollect,
          Effect.timeout("15 seconds"),
          Effect.forkScoped
        );
      yield* Effect.sleep("1 second");
      yield* sender.push([makeEvent(1), makeEvent(2)]);

      const items: readonly SyncBackend.PullResItem<string>[] =
        yield* Fiber.join(collected);
      expect(items).toHaveLength(2);
      expect(items[0]?.batch).toEqual([]);
      const [, second] = items;
      if (second === undefined) {
        throw new Error("expected a notify-driven pull item");
      }
      expect(second.batch.map((entry) => entry.eventEncoded.seqNum)).toEqual([
        1, 2,
      ]);

      yield* server.close;
    }),
  30_000
);

it.live(
  "reconnects with backoff after the relay restarts on the same port",
  () =>
    Effect.gen(function* testGen5() {
      const db = new BetterSqlite3(":memory:");
      const server = yield* startServer(db);
      const port = server.port ?? 0;
      const url = `ws://127.0.0.1:${port}`;
      const backend = yield* makeBackend(url);
      yield* backend.connect;
      yield* backend.push([makeEvent(1)]);

      yield* server.close;
      yield* waitDisconnected(backend);
      const restarted = yield* startServerOnPort(db, port);
      yield* waitConnected(backend);

      const items = yield* backend
        .pull(Option.none())
        .pipe(Stream.runCollect, Effect.timeout("10 seconds"));
      expect(seqNums(items)).toEqual([1]);
      yield* restarted.close;
    }),
  30_000
);

it.live(
  "fails pull with BackendIdMismatchError when the relay was wiped",
  () =>
    Effect.gen(function* testGen6() {
      const db = new BetterSqlite3(":memory:");
      const server = yield* startServer(db);
      const port = server.port ?? 0;
      const url = `ws://127.0.0.1:${port}`;
      const backend = yield* makeBackend(url);
      yield* backend.connect;
      yield* backend.push([makeEvent(1)]);

      yield* server.close;
      yield* waitDisconnected(backend);
      // Wipe: a brand-new database for the restarted relay on the same port.
      const wiped = new BetterSqlite3(":memory:");
      yield* startServerOnPort(wiped, port);
      yield* waitConnected(backend);

      const exit = yield* backend
        .pull(Option.none())
        .pipe(Stream.runCollect, Effect.exit);
      expect(Exit.isFailure(exit)).toBe(true);
      const error = yield* backend
        .pull(Option.none())
        .pipe(Stream.runCollect, Effect.flip);
      expect(error._tag).toBe("BackendIdMismatchError");
      if (error._tag === "BackendIdMismatchError") {
        expect(typeof error.expected).toBe("string");
        expect(typeof error.received).toBe("string");
        expect(error.received).not.toBe(error.expected);
      }
    }),
  30_000
);

it.live(
  "never connects and surfaces offline errors when auth is rejected",
  () =>
    Effect.gen(function* testGen7() {
      const db = new BetterSqlite3(":memory:");
      const server = yield* makeSyncServer({
        db: sqliteDriverFromBetterSqlite3(db),
        getToken: () => false,
        port: 0,
      });
      const url = `ws://127.0.0.1:${server.port}`;
      const backend = yield* makeBackend(url);
      yield* backend.connect.pipe(Effect.forkScoped);
      yield* Effect.sleep("1.5 seconds");

      expect(yield* SubscriptionRef.get(backend.isConnected)).toBe(false);
      const error = yield* backend.push([makeEvent(1)]).pipe(Effect.flip);
      expect(error._tag).toBe("IsOfflineError");
      yield* server.close;
    }),
  30_000
);
