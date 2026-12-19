// Boots the real Evolu relay on an ephemeral port (port 0) and proves the
// owner gate end to end: upgrades from unregistered owners are refused, then
// admitted once the owner registers through the service.
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { Effect, Layer } from "effect";
import { expect, test } from "vitest";

import { makeConfigLayer } from "./config.ts";
import {
  EvoluRelay,
  RELAY_DB_NAME,
  makeEvoluRelayLive,
} from "./evolu-relay.ts";
import type { RelaySqliteDriverKind } from "./evolu-relay.ts";
import { LoggerLive } from "./logger.ts";

// Canonical 22-char Base64Url (Evolu Id shape), never registered up front.
const OWNER_ALLOWED = "aaaaaaaaaaaaaaaaaaaaAg";
const OWNER_SHORT = "short";
const OPEN_TIMEOUT_MS = 5000;
const TEST_TIMEOUT_MS = 60_000;

/**
 * Waits for the WS open event; close, error, or timeout return false instead.
 * Uses the Node 24+ global WebSocket and events.once.
 */
const tryOpenWebSocket = async (url: string): Promise<boolean> => {
  const controller = new AbortController();
  const socket = new WebSocket(url);
  const timer = setTimeout(() => controller.abort(), OPEN_TIMEOUT_MS);
  // Close or error before "open" must end the wait, so they abort the signal
  // that events.once is parked on.
  socket.addEventListener("close", () => controller.abort(), {
    signal: controller.signal,
  });
  socket.addEventListener("error", () => controller.abort(), {
    signal: controller.signal,
  });
  try {
    await once(socket, "open", { signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
    socket.close();
  }
};

const makeRelayTestLayer = (
  userDataDir: string,
  driver: RelaySqliteDriverKind = "auto"
) => {
  const configLayer = makeConfigLayer({ userDataDir });
  return Layer.provide(
    makeEvoluRelayLive({ driver, port: 0 }),
    Layer.merge(configLayer, LoggerLive.pipe(Layer.provide(configLayer)))
  );
};

test(
  "evolu relay admits exactly the registered owners",
  async () => {
    const userDataDir = await mkdtemp(
      path.join(tmpdir(), "linkrove-evolu-relay-")
    );
    try {
      const layer = makeRelayTestLayer(userDataDir);
      const program = Effect.gen(function* verifyRelayGate() {
        const relay = yield* EvoluRelay;
        const boundPort = yield* relay.waitReady();
        expect(relay.isRunning()).toBe(true);
        expect(boundPort).toBeGreaterThan(0);
        expect(relay.port).toBe(boundPort);
        expect(relay.port).not.toBe(49_872);

        const allowedUrl = `ws://127.0.0.1:${relay.port}/?ownerId=${OWNER_ALLOWED}`;
        expect(yield* Effect.promise(() => tryOpenWebSocket(allowedUrl))).toBe(
          false
        );
        expect(
          yield* Effect.promise(() =>
            tryOpenWebSocket(
              `ws://127.0.0.1:${relay.port}/?ownerId=${OWNER_SHORT}`
            )
          )
        ).toBe(false);

        expect(yield* relay.registerOwner(OWNER_ALLOWED)).toBe(true);
        expect(yield* Effect.promise(() => tryOpenWebSocket(allowedUrl))).toBe(
          true
        );

        expect(yield* relay.registerOwner("bad id!")).toBe(false);
      });

      await Effect.runPromise(Effect.provide(program, layer));
    } finally {
      await rm(userDataDir, { force: true, recursive: true });
    }
  },
  TEST_TIMEOUT_MS
);

test(
  "evolu relay initializes cleanly over 0-byte db and restarts over populated db",
  async () => {
    const userDataDir = await mkdtemp(
      path.join(tmpdir(), "linkrove-evolu-restart-")
    );
    try {
      // Seed an empty 0-byte evolu-relay.db before first boot.
      await writeFile(path.join(userDataDir, `${RELAY_DB_NAME}.db`), "");

      const bootAndCheck = Effect.gen(function* verifyBoot() {
        const relay = yield* EvoluRelay;
        const port = yield* relay.waitReady();
        expect(relay.isRunning()).toBe(true);
        expect(yield* relay.registerOwner(OWNER_ALLOWED)).toBe(true);
        const health = yield* Effect.promise(async () => {
          const res = await fetch(`http://127.0.0.1:${String(port)}/health`);
          return res.status;
        });
        expect(health).toBe(200);
      });

      // Boot 1: 0-byte db file must create tables cleanly.
      await Effect.runPromise(
        Effect.provide(bootAndCheck, makeRelayTestLayer(userDataDir))
      );

      // Boot 2: populated db file must restart without "table already exists" failure.
      await Effect.runPromise(
        Effect.provide(bootAndCheck, makeRelayTestLayer(userDataDir))
      );
    } finally {
      await rm(userDataDir, { force: true, recursive: true });
    }
  },
  TEST_TIMEOUT_MS
);

test(
  "evolu relay works end-to-end on the wasm sqlite driver (Windows fallback) and restarts cleanly",
  async () => {
    const userDataDir = await mkdtemp(
      path.join(tmpdir(), "linkrove-evolu-wasm-")
    );
    try {
      const verifyWasmBoot = Effect.gen(function* verifyWasm() {
        const relay = yield* EvoluRelay;
        const port = yield* relay.waitReady();
        expect(relay.isRunning()).toBe(true);
        expect(port).toBeGreaterThan(0);

        const allowedUrl = `ws://127.0.0.1:${port}/?ownerId=${OWNER_ALLOWED}`;
        expect(yield* Effect.promise(() => tryOpenWebSocket(allowedUrl))).toBe(
          false
        );

        expect(yield* relay.registerOwner(OWNER_ALLOWED)).toBe(true);
        expect(yield* Effect.promise(() => tryOpenWebSocket(allowedUrl))).toBe(
          true
        );

        const health = yield* Effect.promise(async () => {
          const res = await fetch(`http://127.0.0.1:${String(port)}/health`);
          return res.status;
        });
        expect(health).toBe(200);
      });

      // Boot 1: initializes SahPool tables on disk.
      await Effect.runPromise(
        Effect.provide(verifyWasmBoot, makeRelayTestLayer(userDataDir, "wasm"))
      );

      // Boot 2: reopens populated SahPool without "table already exists" failure.
      await Effect.runPromise(
        Effect.provide(verifyWasmBoot, makeRelayTestLayer(userDataDir, "wasm"))
      );
    } finally {
      await rm(userDataDir, { force: true, recursive: true });
    }
  },
  TEST_TIMEOUT_MS
);
