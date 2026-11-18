import { expect, it } from "@effect/vitest";
import { makeInMemoryAdapter } from "@livestore/adapter-web";
import { createStore, provideOtel, queryDb } from "@livestore/livestore";
import { Effect } from "effect";

import { makeMappingId, mintNodeId } from "../ids.ts";
import { queries } from "../queries/index.ts";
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
  commit: (...event: readonly unknown[]) => void;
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

const T0 = new Date("2026-01-01T00:00:00Z");

const queryRows = <T>(store: TestStore, def: unknown): T[] =>
  store.query(def) as T[];

interface CommitNodeArgs {
  readonly deleted?: boolean;
  readonly id: string;
  readonly kind?: "bookmark" | "collection" | "separator";
}

/** Upserts one node; optionally trashes it right away. */
const commitNode = (store: TestStore, args: CommitNodeArgs): void => {
  const kind = args.kind ?? "bookmark";
  store.commit(
    events.nodeUpserted({
      externalId: null,
      happenedAt: T0,
      kind,
      nodeId: args.id,
      orderKey: "a0",
      originClientId: null,
      parentId: null,
      sourceBrowser: null,
      sourceProfile: null,
      title: `node ${args.id}`,
      url: kind === "bookmark" ? `https://example.com/${args.id}` : null,
    })
  );
  if (args.deleted === true) {
    store.commit(events.nodeTrashed({ happenedAt: T0, nodeId: args.id }));
  }
};

const commitTagCreated = (
  store: TestStore,
  tagId: string,
  name: string
): void => {
  store.commit(events.tagCreated({ happenedAt: T0, name, tagId }));
};

const commitTagged = (
  store: TestStore,
  bookmarkTagsId: string,
  nodeId: string,
  tagId: string
): void => {
  store.commit(
    events.nodeTagged({ bookmarkTagsId, happenedAt: T0, nodeId, tagId })
  );
};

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

it.effect("nodeRenamed edits title/url and leaves placement + provenance", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      const happenedAt = new Date("2026-01-02T00:00:00Z");
      store.commit(
        events.nodeUpserted({
          externalId: "5",
          happenedAt: T0,
          kind: "bookmark",
          nodeId: "n1",
          orderKey: "a0",
          originClientId: "clientA",
          parentId: "f1",
          sourceBrowser: "chrome",
          sourceProfile: "Default",
          title: "Example",
          url: "https://example.com",
        })
      );
      store.commit(
        events.nodeRenamed({
          happenedAt,
          nodeId: "n1",
          title: "Renamed",
          url: "https://example.com/renamed",
        })
      );
      const rows = queryRows<{
        externalId: string | null;
        kind: string;
        orderKey: string;
        originClientId: string | null;
        parentId: string | null;
        sourceBrowser: string | null;
        sourceProfile: string | null;
        title: string;
        updatedAt: Date;
        url: string | null;
        urlNormalized: string | null;
      }>(store, queryDb(tables.nodes.where({ id: "n1" })));
      expect(rows).toHaveLength(1);
      const [row] = rows;
      if (row === undefined) {
        throw new Error("row missing");
      }
      expect(row.title).toBe("Renamed");
      expect(row.url).toBe("https://example.com/renamed");
      expect(row.urlNormalized).toBe(
        normalizeUrl("https://example.com/renamed")
      );
      expect(row.updatedAt).toEqual(happenedAt);
      // Placement + provenance untouched by the narrow edit event.
      expect(row.orderKey).toBe("a0");
      expect(row.parentId).toBe("f1");
      expect(row.kind).toBe("bookmark");
      expect(row.externalId).toBe("5");
      expect(row.originClientId).toBe("clientA");
      expect(row.sourceBrowser).toBe("chrome");
      expect(row.sourceProfile).toBe("Default");
      yield* Effect.void;
    })
  )
);

it.effect("renaming a collection keeps url null", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "f1", kind: "collection" });
      store.commit(
        events.nodeRenamed({
          happenedAt: T0,
          nodeId: "f1",
          title: "Work stuff",
          url: null,
        })
      );
      const rows = queryRows<{ title: string; url: string | null }>(
        store,
        queryDb(tables.nodes.where({ id: "f1" }))
      );
      expect(rows[0]?.title).toBe("Work stuff");
      expect(rows[0]?.url).toBeNull();
      yield* Effect.void;
    })
  )
);

it.effect("nodeMoved reorders and un-trashes in one event", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "n1" });
      commitNode(store, { id: "n2" });
      store.commit(
        events.nodeMoved({
          happenedAt: T0,
          nodeId: "n1",
          orderKey: "a1:i",
          parentId: null,
        })
      );
      const moved = queryRows<{ deletedAt: Date | null; orderKey: string }>(
        store,
        queryDb(tables.nodes.where({ id: "n1" }))
      );
      expect(moved[0]?.orderKey).toBe("a1:i");
      expect(moved[0]?.deletedAt).toBeNull();

      // Documented trap: moving a trashed row un-trashes it, so the UI must
      // never offer move for trashed nodes.
      store.commit(events.nodeTrashed({ happenedAt: T0, nodeId: "n2" }));
      store.commit(
        events.nodeMoved({
          happenedAt: T0,
          nodeId: "n2",
          orderKey: "a2",
          parentId: null,
        })
      );
      const untrashed = queryRows<{ deletedAt: Date | null }>(
        store,
        queryDb(tables.nodes.where({ id: "n2" }))
      );
      expect(untrashed[0]?.deletedAt).toBeNull();
      yield* Effect.void;
    })
  )
);

it.effect("recursive collection trash in one atomic batch", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "f1", kind: "collection" });
      commitNode(store, { id: "n1", kind: "bookmark" });
      store.commit(
        events.nodeUpserted({
          externalId: null,
          happenedAt: T0,
          kind: "bookmark",
          nodeId: "n2",
          orderKey: "a0",
          originClientId: null,
          parentId: "f1",
          sourceBrowser: null,
          sourceProfile: null,
          title: "node n2",
          url: "https://example.com/n2",
        })
      );
      // Same batch the UI commits: the collection + every live descendant.
      store.commit(
        events.nodeTrashed({ happenedAt: T0, nodeId: "f1" }),
        events.nodeTrashed({ happenedAt: T0, nodeId: "n2" })
      );
      const rows = queryRows<{ deletedAt: Date | null; id: string }>(
        store,
        queryDb(tables.nodes.select())
      );
      expect(rows).toHaveLength(3);
      const trashed = rows.filter((row) => row.deletedAt !== null);
      expect(trashed.map((row) => row.id).toSorted()).toStrictEqual([
        "f1",
        "n2",
      ]);
      yield* Effect.void;
    })
  )
);

it.effect("bookmarks.byId returns the single matching row", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "n1" });
      const rows = queryRows<{ id: string }>(
        store,
        queries.bookmarks.byId("n1")
      );
      expect(rows.map((row) => row.id)).toStrictEqual(["n1"]);
      expect(queryRows(store, queries.bookmarks.byId("missing"))).toStrictEqual(
        []
      );
      yield* Effect.void;
    })
  )
);

it.effect("tag lifecycle: create, rename, trash", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitTagCreated(store, "t1", "read");
      const created = queryRows<{ deletedAt: Date | null; name: string }>(
        store,
        queryDb(tables.tags.select())
      );
      expect(created).toHaveLength(1);
      expect(created[0]?.name).toBe("read");
      expect(created[0]?.deletedAt).toBeNull();

      store.commit(
        events.tagRenamed({ happenedAt: T0, name: "read-later", tagId: "t1" })
      );
      store.commit(events.tagTrashed({ happenedAt: T0, tagId: "t1" }));
      const trashed = queryRows<{ deletedAt: Date | null; name: string }>(
        store,
        queryDb(tables.tags.select())
      );
      expect(trashed[0]?.name).toBe("read-later");
      expect(trashed[0]?.deletedAt).toEqual(T0);
      yield* Effect.void;
    })
  )
);

it.effect("nodeTagged then nodeUntagged flips removedAt", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "n1" });
      commitTagCreated(store, "t1", "read");
      store.commit(
        events.nodeTagged({
          bookmarkTagsId: "bt1",
          happenedAt: T0,
          nodeId: "n1",
          tagId: "t1",
        })
      );
      const active = queryRows<{ removedAt: Date | null }>(
        store,
        queryDb(tables.bookmark_tags.where({ removedAt: null }))
      );
      expect(active).toHaveLength(1);

      store.commit(
        events.nodeUntagged({ bookmarkTagsId: "bt1", happenedAt: T0 })
      );
      const activeAfter = queryRows<{ removedAt: Date | null }>(
        store,
        queryDb(tables.bookmark_tags.where({ removedAt: null }))
      );
      expect(activeAfter).toHaveLength(0);
      yield* Effect.void;
    })
  )
);

it.effect("re-tag with the same join id resurrects without duplicates", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "n1" });
      commitTagCreated(store, "t1", "read");
      store.commit(
        events.nodeTagged({
          bookmarkTagsId: "bt1",
          happenedAt: T0,
          nodeId: "n1",
          tagId: "t1",
        })
      );
      store.commit(
        events.nodeUntagged({ bookmarkTagsId: "bt1", happenedAt: T0 })
      );
      store.commit(
        events.nodeTagged({
          bookmarkTagsId: "bt1",
          happenedAt: T0,
          nodeId: "n1",
          tagId: "t1",
        })
      );
      const joins = queryRows<{ removedAt: Date | null }>(
        store,
        queryDb(tables.bookmark_tags.select())
      );
      expect(joins).toHaveLength(1);
      expect(joins[0]?.removedAt).toBeNull();
      yield* Effect.void;
    })
  )
);

it.effect("re-tag with a fresh join id duplicates the pair", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "n1" });
      commitTagCreated(store, "t1", "read");
      store.commit(
        events.nodeTagged({
          bookmarkTagsId: "bt1",
          happenedAt: T0,
          nodeId: "n1",
          tagId: "t1",
        })
      );
      store.commit(
        events.nodeUntagged({ bookmarkTagsId: "bt1", happenedAt: T0 })
      );
      store.commit(
        events.nodeTagged({
          bookmarkTagsId: "bt2",
          happenedAt: T0,
          nodeId: "n1",
          tagId: "t1",
        })
      );
      // Why the UI must reuse join ids from tags.forNode: a fresh id inserts
      // a second row for the same (nodeId, tagId) pair.
      const joins = queryRows<{ removedAt: Date | null }>(
        store,
        queryDb(tables.bookmark_tags.select())
      );
      expect(joins).toHaveLength(2);
      expect(joins.filter((row) => row.removedAt === null)).toHaveLength(1);
      yield* Effect.void;
    })
  )
);

it.effect("deleting a tag untags all nodes and trashes it in one batch", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      commitNode(store, { id: "n1" });
      commitNode(store, { id: "n2" });
      commitTagCreated(store, "t1", "read");
      commitTagged(store, "bt1", "n1", "t1");
      commitTagged(store, "bt2", "n2", "t1");

      // Same batch the UI commits: untag every active join row, then trash.
      store.commit(
        events.nodeUntagged({ bookmarkTagsId: "bt1", happenedAt: T0 }),
        events.nodeUntagged({ bookmarkTagsId: "bt2", happenedAt: T0 }),
        events.tagTrashed({ happenedAt: T0, tagId: "t1" })
      );
      const joins = queryRows<{ removedAt: Date | null }>(
        store,
        queryDb(tables.bookmark_tags.select())
      );
      expect(joins).toHaveLength(2);
      expect(joins.every((row) => row.removedAt !== null)).toBe(true);
      const tags = queryRows<{ deletedAt: Date | null }>(
        store,
        queryDb(tables.tags.select())
      );
      expect(tags[0]?.deletedAt).toEqual(T0);
      yield* Effect.void;
    })
  )
);

it.effect("listWithCounts counts only live bookmark links", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      // Only n1 (active bookmark) counts; trashed/collection/separator/removed
      // joins are skipped. t2 stays unassigned → count 0.
      commitNode(store, { id: "n1" });
      commitNode(store, { deleted: true, id: "n2" });
      commitNode(store, { id: "f1", kind: "collection" });
      commitNode(store, { id: "s1", kind: "separator" });
      commitTagCreated(store, "t1", "read");
      commitTagCreated(store, "t2", "later");
      commitTagged(store, "bt1", "n1", "t1");
      commitTagged(store, "bt2", "n2", "t1");
      commitTagged(store, "bt3", "f1", "t1");
      commitTagged(store, "bt4", "s1", "t1");
      commitTagged(store, "bt5", "n1", "t1");
      store.commit(
        events.nodeUntagged({ bookmarkTagsId: "bt5", happenedAt: T0 })
      );

      const rows = queryRows<{ count: number; name: string; tagId: string }>(
        store,
        queries.tags.listWithCounts()
      );
      expect(rows).toEqual([
        { count: 0, name: "later", tagId: "t2" },
        { count: 1, name: "read", tagId: "t1" },
      ]);

      // Tag-filtered grid query: only the live tagged bookmark, carrying its
      // aggregated tag names for the card chips.
      const tagged = queryRows<{
        id: string;
        tagNames: string | null;
      }>(
        store,
        queries.bookmarks.inCollectionWithTag({
          includeTrashed: false,
          parentId: null,
          tagId: "t1",
        })
      );
      expect(tagged).toHaveLength(1);
      expect(tagged[0]?.id).toBe("n1");
      expect(tagged[0]?.tagNames).toBe("read");
      yield* Effect.void;
    })
  )
);

it.effect("nodeAspectSet stores aspect; re-ingest leaves it alone", () =>
  runWithStore((store) =>
    Effect.gen(function* testGen() {
      const nodeId = mintNodeId(makeMappingId("chrome", "Default", "9"));
      const provenance = {
        externalId: "9",
        originClientId: "clientA",
        sourceBrowser: "chrome",
        sourceProfile: "Default",
      };
      store.commit(
        events.nodeUpserted({
          happenedAt: T0,
          kind: "bookmark",
          nodeId,
          orderKey: "a0",
          parentId: null,
          title: "Example",
          url: "https://example.com",
          ...provenance,
        })
      );
      store.commit(
        events.nodeAspectSet({ aspect: "portrait", happenedAt: T0, nodeId })
      );
      const rows = queryRows<{ aspect: string | null; title: string }>(
        store,
        queryDb(tables.nodes.select())
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.aspect).toBe("portrait");
      expect(rows[0]?.title).toBe("Example");
      store.commit(
        events.nodeUpserted({
          happenedAt: T0,
          kind: "bookmark",
          nodeId,
          orderKey: "a1",
          parentId: null,
          title: "Example v2",
          url: "https://example.com",
          ...provenance,
        })
      );
      const after = queryRows<{ aspect: string | null; title: string }>(
        store,
        queryDb(tables.nodes.select())
      );
      expect(after).toHaveLength(1);
      expect(after[0]?.aspect).toBe("portrait");
      expect(after[0]?.title).toBe("Example v2");
      yield* Effect.void;
    })
  )
);
