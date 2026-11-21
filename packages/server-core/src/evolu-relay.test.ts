// Boots the real Evolu relay on an ephemeral port (port 0) and proves the
// owner gate end to end: upgrades from unregistered owners are refused, then
// admitted once the owner registers through the service.
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { Effect, Layer } from "effect";
import { expect, test } from "vitest";

import { makeConfigLayer } from "./config.ts";
import { EvoluRelay, makeEvoluRelayLive } from "./evolu-relay.ts";
import { LoggerLive } from "./logger.ts";

// Canonical 22-char Base64Url (Evolu Id shape), never registered up front.
const OWNER_ALLOWED = "aaaaaaaaaaaaaaaaaaaaAg";
const OWNER_SHORT = "short";
const POLL_LIMIT = 50;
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

test(
  "evolu relay admits exactly the registered owners",
  async () => {
    const userDataDir = await mkdtemp(
      path.join(tmpdir(), "bookmark-evolu-relay-")
    );
    // One layer build per process: two provide calls would mint two relays
    // with two disjoint owner sets. LoggerLive needs Config, so it is provided
    // by the same config layer it is merged with (mirrors layers.ts core).
    const configLayer = makeConfigLayer({ userDataDir });
    const layer = Layer.provide(
      makeEvoluRelayLive({ port: 0 }),
      Layer.merge(configLayer, LoggerLive.pipe(Layer.provide(configLayer)))
    );

    const program = Effect.gen(function* verifyRelayGate() {
      const relay = yield* EvoluRelay;

      let running = relay.isRunning();
      for (let polls = 0; polls < POLL_LIMIT && !running; polls += 1) {
        yield* Effect.sleep("100 millis");
        running = relay.isRunning();
      }
      expect(running).toBe(true);
      expect(relay.port).toBeGreaterThan(0);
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
  },
  TEST_TIMEOUT_MS
);
