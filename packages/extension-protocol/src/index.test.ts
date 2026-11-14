import { describe, expect, it } from "vitest";

import {
  contentHashKey,
  encodeFrame,
  parseFrame,
  remoteStateHashKey,
} from "./index.ts";

describe("wire codec", () => {
  it("roundtrips a sensor batch", () => {
    const batch = {
      _tag: "sensorBatch" as const,
      batchId: "b1",
      browserClientId: "bc1",
      ops: [
        {
          _tag: "created" as const,
          externalId: "5",
          happenedAt: "2026-01-01T00:00:00.000Z",
          index: 0,
          parentExternalId: null,
          title: "Example",
          url: "https://example.com",
        },
      ],
      v: 1 as const,
    };
    const frame = encodeFrame(batch);
    const parsed = parseFrame(frame);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value._tag).toBe("sensorBatch");
    }
  });

  it("rejects unknown frames", () => {
    const parsed = parseFrame(JSON.stringify({ _tag: "nope", v: 1 }));
    expect(parsed.ok).toBe(false);
  });

  it("roundtrips an actuator batch with an update carrying url", () => {
    const batch = {
      _tag: "actuatorBatch" as const,
      batchId: "b1",
      ops: [
        {
          _tag: "update" as const,
          externalId: "5",
          opId: "op-1",
          title: "Renamed",
          url: "https://renamed.example",
        },
        {
          _tag: "update" as const,
          externalId: "6",
          opId: "op-2",
          title: "Collection rename",
          url: null,
        },
      ],
      originClientId: "client-1",
      v: 1 as const,
    };
    const frame = encodeFrame(batch);
    const parsed = parseFrame(frame);
    expect(parsed.ok).toBe(true);
    const ops =
      parsed.ok && parsed.value._tag === "actuatorBatch"
        ? parsed.value.ops
        : [];
    expect(ops).toHaveLength(2);
    const [first, second] = ops;
    expect(first?._tag).toBe("update");
    if (first?._tag === "update") {
      expect(first.url).toBe("https://renamed.example");
    }
    expect(second?._tag).toBe("update");
    if (second?._tag === "update") {
      expect(second.url).toBeNull();
    }
    // A frame without the required url field must be rejected (lockstep).
    const legacy = parseFrame(
      JSON.stringify({
        _tag: "actuatorBatch",
        batchId: "b1",
        ops: [{ _tag: "update", externalId: "5", opId: "op-1", title: "x" }],
        originClientId: "client-1",
        v: 1,
      })
    );
    expect(legacy.ok).toBe(false);
  });

  it("computes stable content hash keys", () => {
    expect(contentHashKey("A", "https://x")).toBe("A https://x");
    expect(contentHashKey("A", null)).toBe("A ");
  });

  it("computes remote state hash keys including the parent", () => {
    expect(remoteStateHashKey("A", "https://x", "9")).toBe("A https://x 9");
    expect(remoteStateHashKey("A", "https://x", null)).toBe("A https://x ");
    expect(remoteStateHashKey("Work", null, "4")).toBe("Work  4");
  });
});
