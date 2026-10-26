import { describe, expect, it } from "vitest";

import { contentHashKey, encodeFrame, parseFrame } from "./index.ts";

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

  it("computes stable content hash keys", () => {
    expect(contentHashKey("A", "https://x")).toBe("A https://x");
    expect(contentHashKey("A", null)).toBe("A ");
  });
});
