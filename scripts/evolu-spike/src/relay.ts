// Evolu relay pinned to a data dir via the createSqliteDriver dep override.
// Binds all interfaces; clients dial ws://127.0.0.1:49873/.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { Port, ok } from "@evolu/common";
import { createRelay, createRelayDeps, runMain } from "@evolu/nodejs";

import { createPinnedDriver } from "./lib/pinned-sqlite.ts";

const dataDir =
  process.env.EVOLU_SPIKE_DATA_DIR ?? "/tmp/evolu-spike-relay-data";
mkdirSync(dataDir, { recursive: true });

const base = createRelayDeps();
let driverName = "";

const deps = {
  ...base,
  createSqliteDriver: (name, options) => {
    driverName ||= String(name);
    process.stdout.write(
      `[relay] driver pinned to ${resolve(dataDir, `${String(name)}.db`)}\n`
    );
    return createPinnedDriver(dataDir)(name, options);
  },
};

void runMain(deps)(async (run) => {
  const relay = await run.ok(
    createRelay({
      isOwnerWithinQuota: () => true,
      name: "evolu-spike-relay",
      port: Port.orThrow(49_873),
    })
  );
  process.stdout.write(`[relay] listening on port ${relay.port}\n`);
  process.stdout.write('[relay] health: GET /health → {"status":"ok"}\n');
  return ok(relay);
});
