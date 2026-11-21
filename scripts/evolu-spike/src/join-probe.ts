// Dump worker console entries through the BROADCAST channel (stored mode).
import { inspect } from "node:util";

import {
  Mnemonic,
  RelayUrl,
  createAppOwner,
  createBroadcastChannel,
  createConsole,
  createConsoleStoreOutput,
  createEvolu,
  createMessageChannel,
  createMessagePort,
  createOwnerWebSocketTransport,
  createRun,
  createSharedWorker,
  createWebSocket,
  createWorker,
  createXChaCha20Poly1305,
  getOrThrow,
  mnemonicToOwnerSecret,
  testCreateLockManager,
} from "@evolu/common";
import {
  consoleEntryOrErrorBroadcastChannelName,
  createEvoluDeps,
  initSharedWorker,
  startDbWorker,
} from "@evolu/common/local-first";

import { bookmarkSchema } from "../../../packages/schema/src/schema.ts";
import { createPinnedDriver, deleteDbFiles } from "./lib/pinned-sqlite.ts";

const dump = (label, args) => {
  const text = args
    .map((a) => (typeof a === "string" ? a : inspect(a, { depth: 2 })))
    .join(" ");
  process.stdout.write(`[${label}] ${text}\n`);
};

const consoleStoreOutput = createConsoleStoreOutput();
const console = createConsole({ level: "trace", output: consoleStoreOutput });

const mnemonicText = process.argv[2] ?? "";
const relayBase = process.argv[3] ?? "ws://127.0.0.1:49872/";
const mnemonic = getOrThrow(
  Mnemonic.fromUnknown(mnemonicText.normalize("NFKD").trim())
);
const owner = createAppOwner(mnemonicToOwnerSecret(mnemonic));
const lockManager = testCreateLockManager();
const workerDeps = {
  console,
  consoleStoreOutputEntry: consoleStoreOutput.entry,
  createBroadcastChannel,
  createMessageChannel,
  createMessagePort,
  createSqliteDriver: createPinnedDriver("/tmp/p6-join-client"),
  createWebSocket,
  deleteDatabaseFiles: deleteDbFiles("/tmp/p6-join-client"),
  lockManager,
  xChaCha20Poly1305: createXChaCha20Poly1305(),
};
const createDbWorker = () =>
  createWorker((self) => {
    void createRun(workerDeps)(startDbWorker(self));
  });
const createStoredWorker = () =>
  createSharedWorker((self) => {
    void createRun(workerDeps)(initSharedWorker(self));
  });

// The stored worker broadcasts console entries on this channel name.
const chan = createBroadcastChannel(consoleEntryOrErrorBroadcastChannelName);
chan.onMessage = (message) => {
  if (message && typeof message === "object" && "entry" in message) {
    dump(message.entry.method, message.entry.args);
  } else {
    dump("bc", [message]);
  }
};

const evoluDeps = createEvoluDeps({
  console,
  consoleStoreOutputEntry: consoleStoreOutput.entry,
  createBroadcastChannel,
  createDbWorker,
  createMessageChannel,
  createStoredWorker,
  getDevicePersistence: async () => "Persisted",
  lockManager,
  reloadApp: () => {},
  xChaCha20Poly1305: createXChaCha20Poly1305(),
});
const run = createRun(evoluDeps);
const evolu = await run.orThrow(
  createEvolu(bookmarkSchema, {
    appName: "p6-join",
    appOwner: owner,
    transports: [
      createOwnerWebSocketTransport({
        ownerId: owner.id,
        url: RelayUrl.orThrow(relayBase),
      }),
    ],
  })
);
process.stdout.write("client up; waiting 15s\n");
setTimeout(async () => {
  await evolu[Symbol.asyncDispose]();
  process.exit(0);
}, 15_000);
