import { Config } from "@bookmark/server-core/config";
import { HostSyncServer } from "@bookmark/server-core/host-sync-server";
import { RelayLive } from "@bookmark/server-core/layers";
// Relay: thin Effect main composing the server-core relay layers. Serves the
// @bookmark/sync relay on RELAY_PORT (49872) with data under $BOOKMARK_RELAY_DATA
// (default ./relay-data).
import { Effect, ManagedRuntime } from "effect";

const runtime = ManagedRuntime.make(RelayLive);

const program = Effect.gen(function* relayMain() {
  const config = yield* Config;
  const hostSync = yield* HostSyncServer;
  const started = yield* hostSync.start().pipe(
    Effect.map(() => true),
    Effect.catch((error) =>
      Effect.gen(function* relayStartFailed() {
        yield* Effect.logError(`relay start failed: ${error.message}`);
        return false;
      })
    )
  );
  if (!started) {
    process.exitCode = 1;
    return;
  }
  yield* Effect.log(
    `bookmark relay listening on 127.0.0.1:${String(config.ports.relay)} (data: ${config.paths.relayDataDir})`
  );
});

const dispose = (): void => {
  void runtime.dispose();
};

process.on("SIGINT", dispose);
process.on("SIGTERM", dispose);

const main = async (): Promise<void> => {
  try {
    await runtime.runPromise(program);
  } catch (error) {
    console.log("relay runtime failed:", error);
    process.exitCode = 1;
  }
};

void main();
