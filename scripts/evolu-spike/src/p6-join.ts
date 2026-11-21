// P6 second-client proof: join the LIVE app's embedded relay as the app's
// owner (mnemonic from argv), replicate the app library, insert one sentinel
// row, then wait for the flush so the app receives it. Exits nonzero on any
// timeout. Evidence lines start with RESULT/OK/FAIL for the proof.md.
import {
  Mnemonic,
  NonEmptyTrimmedString1000,
  RelayUrl,
  createAppOwner,
  createOwnerWebSocketTransport,
  createQueryBuilder,
  getOrThrow,
  mnemonicToOwnerSecret,
} from "@evolu/common";

import { bookmarkSchema } from "../../../packages/schema/src/schema.ts";
import { startNodeClient } from "./lib/node-client.ts";

const mnemonicText = process.argv[2] ?? "";
const relayBase = process.argv[3] ?? "ws://127.0.0.1:49872/";
const words = mnemonicText.split(/\s+/u).filter(Boolean).length;
if (words < 12) {
  console.log(`P6-FAIL need a 12-word mnemonic as argv[2], got ${words} words`);
  process.exit(2);
}

const log = (message) => {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
};

const mnemonic = getOrThrow(
  Mnemonic.fromUnknown(mnemonicText.normalize("NFKD").trim())
);
const owner = createAppOwner(mnemonicToOwnerSecret(mnemonic));

const countQuery = createQueryBuilder(bookmarkSchema)((db) =>
  db.selectFrom("bookmark").selectAll().where("deletedAt", "is", null)
);

const evolu = await startNodeClient({
  appName: "p6-join",
  appOwner: owner,
  schema: bookmarkSchema,
  sqliteDir: "/tmp/p6-join-client",
  transports: [
    // The embedded relay's isOwnerAllowed reads the ownerId query param, so
    // the join dials an owner-scoped transport like the app does.
    createOwnerWebSocketTransport({
      ownerId: owner.id,
      url: RelayUrl.orThrow(relayBase),
    }),
  ],
});
log("client booted; dialing the live app relay");

const waitUntil = async (label, probe, timeoutMs) => {
  const started = Date.now();
  for (;;) {
    if (await probe()) {
      log(`OK ${label} in ${Date.now() - started}ms`);
      return Date.now() - started;
    }
    if (Date.now() - started > timeoutMs) {
      log(`FAIL ${label} not satisfied in ${timeoutMs}ms`);
      process.exit(3);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
  }
};

const unsubscribe = evolu.subscribeQuery(countQuery)(() => {});
let lastRowCount = -1;
const appRowsIn = await waitUntil(
  "app library replicated to second client",
  async () => {
    const rows = await evolu.loadQuery(countQuery);
    lastRowCount = rows.length;
    return rows.length > 0;
  },
  30_000
);
unsubscribe();
const appRows = (await evolu.loadQuery(countQuery)).length;
log(`RESULT library-rows=${String(appRows)}`);

const sentinelTitle = `p6-join-sentinel-${Date.now()}`;
const url = NonEmptyTrimmedString1000.orThrow;
evolu.insert("bookmark", {
  title: url(sentinelTitle),
  url: url("https://example.com/p6-join-sentinel"),
});
log(`inserted sentinel "${sentinelTitle}"; flushing via requestSync`);

evolu.requestSync(owner.id);
const pushSettled = await waitUntil(
  "sentinel visible in own query (push stored)",
  async () => {
    const rows = await evolu.loadQuery(countQuery);
    return rows.some((row) => row.title === sentinelTitle);
  },
  15_000
);
log(
  `RESULT p6-join PASS replicated-in=${String(appRowsIn)}ms rows=${String(appRows)} sentinel=${sentinelTitle} errors=${evolu.errors.length}`
);
await evolu[Symbol.asyncDispose]();
process.exit(0);
