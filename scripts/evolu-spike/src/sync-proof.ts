// Two-client sync proof: A creates an owner and inserts bookmarks; B joins by
// mnemonic import through the relay. Run as:
//   node src/sync-proof.ts A-init
//   node src/sync-proof.ts B-init
//   node src/sync-proof.ts A-verify
//   node dir sync-proof.ts B-verify
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import {
  Mnemonic,
  NonEmptyTrimmedString1000,
  WebSocketUrl,
  createQueryBuilder,
  createRunDefaultDeps,
  getOrThrow,
  sqliteTrue,
} from "@evolu/common";
import {
  createAppOwner,
  createOwnerSecret,
  mnemonicToOwnerSecret,
} from "@evolu/common/local-first";

import { startNodeClient } from "./lib/node-client.ts";
import { bookmarkSchema } from "./schema.ts";

const dir = "/tmp/evolu-spike-sync";
const stateDir = `${dir}/state`;
const relayUrl = "ws://127.0.0.1:49873/";
const log = (message: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
};

const mkdir = mkdirSync(stateDir, { recursive: true });

const createQuery = createQueryBuilder(bookmarkSchema);
const allQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select(["id", "title", "url"])
    .where("isDeleted", "is not", sqliteTrue)
);
const countQuery = createQuery((db) =>
  db
    .selectFrom("bookmark")
    .select("id")
    .where("isDeleted", "is not", sqliteTrue)
);

const waitUntil = async (
  label: string,
  timeoutMs: number,
  check: () => Promise<boolean>
): Promise<number> => {
  const started = Date.now();
  for (;;) {
    if (await check()) {
      const elapsed = Date.now() - started;
      log(`${label} satisfied after ${elapsed}ms`);
      return elapsed;
    }
    if (Date.now() - started > timeoutMs) {
      log(`FAIL: ${label} not satisfied within ${timeoutMs}ms`);
      process.exit(3);
      return -1;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
  }
};

const startClient = async (role: string) => {
  const mnemonicText = readFileSync(`${stateDir}/mnemonic.txt`, "utf-8");
  const mnemonic = getOrThrow(
    Mnemonic.fromUnknown(mnemonicText.normalize("NFKD").trim())
  );
  const owner = createAppOwner(mnemonicToOwnerSecret(mnemonic));
  const evolu = await startNodeClient({
    appName: `sync-proof-${role}`,
    appOwner: owner,
    schema: bookmarkSchema,
    sqliteDir: `${dir}/${role}`,
    transports: [{ type: "WebSocket", url: WebSocketUrl.orThrow(relayUrl) }],
  });
  return evolu;
};

const [role, phase] = (process.argv[2] ?? "").split("-");

if (role === "A" && phase === "init") {
  log("A-init: creating owner");
  const owner = createAppOwner(createOwnerSecret(createRunDefaultDeps()));
  const evolu = await startNodeClient({
    appName: "sync-proof-a",
    appOwner: owner,
    schema: bookmarkSchema,
    sqliteDir: `${dir}/A`,
    transports: [{ type: "WebSocket", url: WebSocketUrl.orThrow(relayUrl) }],
  });
  log("A-init: client started, inserting 50 bookmarks");
  const url = NonEmptyTrimmedString1000.orThrow;
  const insertStart = Date.now();
  for (let i = 0; i < 50; i++) {
    evolu.insert("bookmark", {
      title: url(`bookmark ${String(i).padStart(3, "0")} mid-corpus-hit`),
      url: url(`https://example.com/${i}/page`),
    });
  }
  const inserted = Date.now() - insertStart;
  log(`A-init: 50 inserts done in ${inserted}ms`);
  await waitUntil("A local query shows 50 rows", 15_000, async () => {
    const rows = await evolu.loadQuery(countQuery);
    return rows.length === 50;
  });
  const sentinelTitle = `sentinel-${Date.now()}`;
  const t0 = Date.now();
  evolu.insert("bookmark", {
    title: url(sentinelTitle),
    url: url("https://example.com/sentinel"),
  });
  writeFileSync(`${stateDir}/mnemonic.txt`, owner.mnemonic);
  writeFileSync(
    `${stateDir}/sentinel.json`,
    JSON.stringify({ t0, title: sentinelTitle })
  );
  log(`A-init: sentinel written at t0=${t0}; staying alive 25s for B`);
  await new Promise((resolve) => {
    setTimeout(resolve, 25_000);
  });
  await evolu.dispose();
  process.exit(0);
}

if (role === "B" && phase === "init") {
  log("B-init: booting from A's mnemonic");
  const evolu = await startClient("B");
  const sentinel = JSON.parse(
    readFileSync(`${stateDir}/sentinel.json`, "utf-8")
  ) as { t0: number; title: string };
  const latency = await waitUntil(
    "B sees sentinel row (sync round-trip)",
    30_000,
    async () => {
      const rows = await evolu.loadQuery(allQuery);
      return rows.some((row) => row.title === sentinel.title);
    }
  );
  const allSeen = await waitUntil("B sees all 51 rows", 30_000, async () => {
    const rows = await evolu.loadQuery(countQuery);
    return rows.length === 51;
  });
  log(
    `RESULT B-init PASS round-trip=${latency}ms all-rows-in=${allSeen}ms errors=${evolu.errors.length}`
  );
  writeFileSync(
    `${stateDir}/b-init-result.json`,
    JSON.stringify({
      allSeen,
      latency,
      ok: true,
    })
  );
  await evolu.dispose();
  process.exit(0);
}

if (phase === "verify") {
  const evolu = await startClient(role);
  log(`${role}-verify: booted, waiting for all 51 rows`);
  const waited = await waitUntil(
    `${role}-verify sees all 51 rows`,
    30_000,
    async () => {
      const rows = await evolu.loadQuery(countQuery);
      return rows.length === 51;
    }
  );
  const rows = await evolu.loadQuery(allQuery);
  const sample = rows
    .slice(0, 3)
    .map((row) => row.title)
    .join(" | ");
  log(
    `RESULT ${role}-verify PASS waited=${waited}ms sample=${sample} errors=${evolu.errors.length}`
  );
  await evolu.dispose();
  process.exit(0);
}

log(`FAIL: unknown role/phase ${String(role)} ${String(phase)}`);
process.exit(2);
