import { expect, it } from "@effect/vitest";
import { makeInMemoryAdapter } from "@livestore/adapter-web";
import { createStore, provideOtel, queryDb } from "@livestore/livestore";
import { Effect } from "effect";

import { makeMappingId, mintNodeId } from "../ids.ts";
import { normalizeUrl } from "../url.ts";
import { events } from "./events.ts";
import { schema } from "./schema.ts";
import { tables } from "./tables.ts";

const makeStore = Effect.fn("makeStore")(function* makeStoreGen() {
  const store = yield* createStore({
    adapter: makeInMemoryAdapter(),
    schema,
    storeId: "smoke",
  });
  return store;
});

interface TestStore {
  commit: (event: unknown) => void;
  query: (queryable: unknown) => unknown;
}

/** Runs `f` with a fresh in-memory store, scoped + OTEL-provided. */
const runWithStore = (f: (store: TestStore) => Effect.Effect<void>) =>
  Effect.gen(function* runWithStoreGen() {
    return yield* Effect.gen(function* scopedGen() {
      const store = (yield* makeStore()) as TestStore;
      return yield* f(store);
    }).pipe(Effect.scoped);
  }).pipe(provideOtel({}));

it.effect("nodeUpserted twice produces one row with normalized url", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      const nodeId = mintNodeId(makeMappingId("chrome", "Default", "5"));
      const happenedAt = new Date("2026-01-01T00:00:00Z");
      const provenance = {
        externalId: "5",
        originClientId: "clientA",
        sourceBrowser: "chrome",
        sourceProfile: "Default",
      };
      store.commit(
        events.nodeUpserted({
          happenedAt,
          kind: "bookmark",
          nodeId,
          orderKey: "a0",
          parentId: null,
          title: "Example",
          url: "https://EXAMPLE.com:443/?utm_source=x&utm_medium=y&b=2&a=1/",
          ...provenance,
        })
      );
      store.commit(
        events.nodeUpserted({
          happenedAt,
          kind: "bookmark",
          nodeId,
          orderKey: "a1",
          parentId: null,
          title: "Example v2",
          url: "https://example.com?a=1&b=2",
          ...provenance,
        })
      );
      const rows = store.query(queryDb(tables.nodes.select())) as {
        title?: string;
        urlNormalized?: string | null;
      }[];
      expect(rows).toHaveLength(1);
      expect(rows[0]?.title).toBe("Example v2");
      expect(rows[0]?.urlNormalized).toBe(
        normalizeUrl("https://example.com?a=1&b=2")
      );
      yield* Effect.void;
    })
  )
);
