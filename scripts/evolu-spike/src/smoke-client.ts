// One-insert smoke test of startNodeClient.
import {
  NonEmptyTrimmedString1000,
  createQueryBuilder,
  createRunDefaultDeps,
} from "@evolu/common";
import { createAppOwner, createOwnerSecret } from "@evolu/common/local-first";

import { startNodeClient } from "./lib/node-client.ts";
import { bookmarkSchema } from "./schema.ts";

const deps = createRunDefaultDeps();
const owner = createAppOwner(createOwnerSecret(deps));

const evolu = await startNodeClient({
  appName: "spike-smoke",
  appOwner: owner,
  schema: bookmarkSchema,
  sqliteDir: "/tmp/evolu-spike-smoke",
  transports: [],
});

const createQuery = createQueryBuilder(bookmarkSchema);
const allQuery = createQuery((db) => db.selectFrom("bookmark").selectAll());

evolu.insert("bookmark", {
  title: NonEmptyTrimmedString1000.orThrow("smoke probe row"),
  url: NonEmptyTrimmedString1000.orThrow("https://example.com/probe"),
});

await new Promise((resolve) => {
  setTimeout(resolve, 1500);
});

const rows = await evolu.loadQuery(allQuery);
console.log("rows:", rows.length);
console.log("first:", rows[0]?.title, rows[0]?.url);
console.log("errors:", evolu.errors.length);

await evolu.dispose();
