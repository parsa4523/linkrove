// actuator-ops tests: pure op builders for pushes toward one target source.
import { remoteStateHashKey } from "@bookmark/extension-protocol";
import type { MappingRow } from "@bookmark/ingest/diff";
import { describe, expect, it } from "vitest";

import { buildNodePushOps, buildReorderOps } from "./actuator-ops";
import type { NodeRow } from "./actuator-ops";

const PREFIX = "chrome:ext:";

const row = (args: {
  readonly id: string;
  readonly kind?: string;
  readonly orderKey?: string;
  readonly parentId?: string | null;
  readonly title?: string;
  readonly url?: string | null;
}): NodeRow => ({
  deletedAt: null,
  id: args.id,
  kind: args.kind ?? "bookmark",
  orderKey: args.orderKey ?? "a0",
  parentId: args.parentId ?? null,
  title: args.title ?? `T-${args.id}`,
  url: args.url ?? null,
});

const mapping = (args: {
  readonly externalId: string;
  readonly lastPushedHash?: string | null;
  readonly nodeId: string;
}): MappingRow => ({
  id: `${PREFIX}${args.externalId}`,
  lastPushedAt: args.lastPushedHash === undefined ? null : new Date(0),
  lastPushedHash: args.lastPushedHash ?? null,
  lastSeenAt: new Date(0),
  nodeId: args.nodeId,
  removedAt: null,
});

describe("buildNodePushOps", () => {
  it("creates unmapped bookmarks at the bookmark bar", () => {
    const plan = buildNodePushOps({
      batchId: "batch-1",
      liveRows: [row({ id: "n1", title: "Docs", url: "https://docs.example" })],
      mappings: [],
      nodeIds: ["n1"],
      prefix: PREFIX,
    });
    expect(plan.ops.map((op) => op._tag)).toStrictEqual(["create"]);
    const [createOp] = plan.ops;
    expect(createOp).toMatchObject({
      _tag: "create",
      index: null,
      parentExternalId: null,
      title: "Docs",
      url: "https://docs.example",
    });
    expect(plan.pendings[0]).toMatchObject({
      echoHash: "Docs https://docs.example",
      hash: remoteStateHashKey("Docs", "https://docs.example", null),
      kind: "create",
      nodeId: "n1",
    });
  });

  it("emits the collection create before its children", () => {
    const plan = buildNodePushOps({
      batchId: "batch-1",
      liveRows: [
        row({ id: "f1", kind: "collection", title: "Work", url: null }),
        row({
          id: "n1",
          parentId: "f1",
          title: "Docs",
          url: "https://d.example",
        }),
      ],
      mappings: [],
      nodeIds: ["n1", "f1"],
      prefix: PREFIX,
    });
    // Ancestor first; the child's create cannot reference the not-yet-created
    // collection, so it lands at the bookmark bar until a follow-up reconcile.
    expect(plan.ops.map((op) => op._tag)).toStrictEqual(["create", "create"]);
    expect(plan.ops[0]).toMatchObject({
      _tag: "create",
      title: "Work",
      url: null,
    });
    expect(plan.ops[1]).toMatchObject({
      parentExternalId: null,
      title: "Docs",
    });
    expect(plan.pendings.map((pending) => pending.kind)).toStrictEqual([
      "create",
      "create",
    ]);
  });

  it("pushes update + move for a mapped node whose hash diverged", () => {
    const plan = buildNodePushOps({
      batchId: "batch-1",
      liveRows: [
        row({ id: "f1", kind: "collection", title: "Work", url: null }),
        row({
          id: "n1",
          parentId: "f1",
          title: "Edited",
          url: "https://d.example",
        }),
      ],
      mappings: [
        mapping({ externalId: "fExt", nodeId: "f1" }),
        mapping({ externalId: "nExt", nodeId: "n1" }),
      ],
      nodeIds: ["n1"],
      prefix: PREFIX,
    });
    expect(plan.ops.map((op) => op._tag)).toStrictEqual(["update", "move"]);
    const [updateOp, moveOp] = plan.ops;
    if (updateOp._tag !== "update" || moveOp._tag !== "move") {
      throw new Error("wrong op tags");
    }
    expect(updateOp.title).toBe("Edited");
    expect(updateOp.url).toBe("https://d.example");
    expect(moveOp.parentExternalId).toBe("fExt");
    expect(
      plan.pendings.every(
        (pending) => pending.kind === "update" || pending.kind === "move"
      )
    ).toBe(true);
  });

  it("pushes nothing when the stored hash matches canonical state", () => {
    const liveRows = [
      row({ id: "n1", title: "Docs", url: "https://d.example" }),
    ];
    const mappings = [
      mapping({
        externalId: "nExt",
        lastPushedHash: remoteStateHashKey("Docs", "https://d.example", null),
        nodeId: "n1",
      }),
    ];
    const plan = buildNodePushOps({
      batchId: "batch-1",
      liveRows,
      mappings,
      nodeIds: ["n1"],
      prefix: PREFIX,
    });
    expect(plan.ops).toStrictEqual([]);
    expect(plan.pendings).toStrictEqual([]);
  });

  it("emits a remove for a mapped node that is no longer live", () => {
    const plan = buildNodePushOps({
      batchId: "batch-1",
      liveRows: [],
      mappings: [
        mapping({
          externalId: "nExt",
          lastPushedHash: remoteStateHashKey("Docs", "https://d.example", null),
          nodeId: "n1",
        }),
      ],
      nodeIds: ["n1"],
      prefix: PREFIX,
    });
    expect(plan.ops).toStrictEqual([
      { _tag: "remove", externalId: "nExt", opId: plan.ops[0]?.opId },
    ]);
    expect(plan.pendings[0]).toMatchObject({
      echoHash: null,
      kind: "remove",
      nodeId: "n1",
    });
  });
});

describe("buildReorderOps", () => {
  it("moves mapped children at canonical indexes", () => {
    const liveRows = [
      row({ id: "n2", orderKey: "a1", title: "B", url: "https://b.example" }),
      row({ id: "n1", orderKey: "a0", title: "A", url: "https://a.example" }),
    ];
    const mappings = [
      mapping({ externalId: "aExt", nodeId: "n1" }),
      mapping({ externalId: "bExt", nodeId: "n2" }),
    ];
    const plan = buildReorderOps({
      batchId: "batch-1",
      liveRows,
      mappings,
      prefix: PREFIX,
      targetCollectionId: null,
    });
    expect(plan.ops.map((op) => op._tag)).toStrictEqual(["move", "move"]);
    // Canonical order (a0 < a1): n1 at index 0, n2 at index 1.
    expect(plan.ops[0]).toMatchObject({ externalId: "aExt", index: 0 });
    expect(plan.ops[1]).toMatchObject({ externalId: "bExt", index: 1 });
  });

  it("returns no ops when the target collection is unmapped", () => {
    const plan = buildReorderOps({
      batchId: "batch-1",
      liveRows: [
        row({
          id: "f1",
          kind: "collection",
          orderKey: "a0",
          title: "W",
          url: null,
        }),
        row({
          id: "n1",
          orderKey: "a1",
          parentId: "f1",
          title: "A",
          url: "https://a.example",
        }),
      ],
      mappings: [mapping({ externalId: "aExt", nodeId: "n1" })],
      prefix: PREFIX,
      targetCollectionId: "f1",
    });
    expect(plan.ops).toStrictEqual([]);
  });
});
