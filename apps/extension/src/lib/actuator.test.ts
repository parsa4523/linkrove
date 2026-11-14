import { describe, expect, it } from "vitest";

import { createActuator } from "./actuator.ts";
import type { ActuatorBatchMessage } from "./wire-types.ts";

interface RecordedCall {
  readonly kind: "create" | "move" | "remove" | "removeTree" | "update";
  readonly args: readonly unknown[];
}

interface Harness {
  readonly acks: {
    code: string | null;
    externalId: string | null;
    ok: boolean;
    opId: string;
  }[];
  api: {
    created: {
      index?: number;
      parentId: string;
      title: string;
      url?: string;
    }[];
    calls: RecordedCall[];
    moves: { id: string; destination: { index?: number; parentId?: string } }[];
    updates: { id: string; changes: { title?: string; url?: string } }[];
  };
  core: ReturnType<typeof createActuator>;
}

const TREE = [
  {
    children: [
      { id: "1", title: "Bookmarks bar" },
      { children: [{ id: "10", title: "Nested" }], id: "2", title: "Other" },
    ],
    id: "0",
    title: "root",
  },
];

const createHarness = (): Harness => {
  const acks: Harness["acks"] = [];
  const created: Harness["api"]["created"] = [];
  const moves: Harness["api"]["moves"] = [];
  const updates: Harness["api"]["updates"] = [];
  let createCounter = 0;
  const deps = {
    api: {
      create: (details: {
        index?: number;
        parentId: string;
        title: string;
        url?: string;
      }): Promise<{ id: string }> => {
        created.push(details);
        createCounter += 1;
        return Promise.resolve({ id: `new-${String(createCounter)}` });
      },
      get: (): Promise<{ id: string }[]> => Promise.resolve([]),
      getTree: (): Promise<typeof TREE> => Promise.resolve(TREE),
      move: (
        id: string,
        destination: { index?: number; parentId?: string }
      ): Promise<{ id: string }> => {
        moves.push({ destination, id });
        return Promise.resolve({ id });
      },
      remove: (_id: string): Promise<void> => Promise.resolve(),
      removeTree: (_id: string): Promise<void> => Promise.resolve(),
      update: (
        id: string,
        changes: { title?: string; url?: string }
      ): Promise<{ id: string }> => {
        updates.push({ changes, id });
        return Promise.resolve({ id });
      },
    },
    isOwnOrigin: (_originClientId: string): boolean => false,
    onAck: (ack: Harness["acks"][number]): void => {
      acks.push(ack);
    },
    onLog: (_message: string): void => {},
  };
  return {
    acks,
    api: { calls: [], created, moves, updates },
    core: createActuator(deps),
  };
};

const batch = (ops: ActuatorBatchMessage["ops"]): ActuatorBatchMessage => ({
  _tag: "actuatorBatch",
  batchId: "batch-1",
  ops,
  originClientId: "desktop-1",
  v: 1,
});

const ackFor = (harness: Harness, opId: string): Harness["acks"][number] => {
  const ack = harness.acks.find((entry) => entry.opId === opId);
  if (ack === undefined) {
    throw new Error(`no ack for ${opId}`);
  }
  return ack;
};

describe("extension actuator", () => {
  it("applies an update carrying title and url", async () => {
    const harness = createHarness();
    await harness.core.applyBatch(
      batch([
        {
          _tag: "update",
          externalId: "10",
          opId: "op-1",
          title: "Renamed",
          url: "https://renamed.example",
        },
      ])
    );
    expect(harness.api.updates).toStrictEqual([
      {
        changes: { title: "Renamed", url: "https://renamed.example" },
        id: "10",
      },
    ]);
    expect(ackFor(harness, "op-1")).toMatchObject({
      code: null,
      externalId: "10",
      ok: true,
    });
  });

  it("sends only the url when the title is null", async () => {
    const harness = createHarness();
    await harness.core.applyBatch(
      batch([
        {
          _tag: "update",
          externalId: "10",
          opId: "op-1",
          title: null,
          url: "https://moved.example",
        },
      ])
    );
    expect(harness.api.updates[0]?.changes).toStrictEqual({
      url: "https://moved.example",
    });
  });

  it("acks noop without touching the browser when title and url are null", async () => {
    const harness = createHarness();
    await harness.core.applyBatch(
      batch([
        {
          _tag: "update",
          externalId: "10",
          opId: "op-1",
          title: null,
          url: null,
        },
      ])
    );
    expect(harness.api.updates).toStrictEqual([]);
    expect(ackFor(harness, "op-1")).toMatchObject({
      code: "noop",
      ok: true,
    });
  });

  it("creates a collection for a create op with url null", async () => {
    const harness = createHarness();
    await harness.core.applyBatch(
      batch([
        {
          _tag: "create",
          index: null,
          opId: "op-1",
          parentExternalId: null,
          title: "Work",
          url: null,
        },
      ])
    );
    expect(harness.api.created[0]).toMatchObject({
      parentId: "1",
      title: "Work",
    });
    expect(ackFor(harness, "op-1")).toMatchObject({
      externalId: "new-1",
      ok: true,
    });
  });

  it("moves a node across parents", async () => {
    const harness = createHarness();
    await harness.core.applyBatch(
      batch([
        {
          _tag: "move",
          externalId: "10",
          index: 0,
          opId: "op-1",
          parentExternalId: "1",
        },
      ])
    );
    expect(harness.api.moves).toStrictEqual([
      { destination: { index: 0, parentId: "1" }, id: "10" },
    ]);
  });

  it("fails an update for an unknown external id", async () => {
    const harness = createHarness();
    await harness.core.applyBatch(
      batch([
        {
          _tag: "update",
          externalId: "missing",
          opId: "op-1",
          title: "X",
          url: null,
        },
      ])
    );
    expect(harness.api.updates).toStrictEqual([]);
    expect(ackFor(harness, "op-1")).toMatchObject({
      code: "browserError",
      ok: false,
    });
  });
});
