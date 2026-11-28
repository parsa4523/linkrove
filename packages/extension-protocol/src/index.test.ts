import { describe, expect, it } from "vitest";

import {
  contentHashKey,
  encodeFrame,
  parseFrame,
  remoteStateHashKey,
} from "./index.ts";
import type { WireMessage } from "./index.ts";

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

  it("computes stable fixed-length content hash keys", () => {
    const a = contentHashKey("A", "https://x");
    expect(a).toMatch(/^[0-9a-f]{64}$/u);
    expect(contentHashKey("A", "https://x")).toBe(a);
    expect(contentHashKey("A", null)).not.toBe(a);
    // Real-world URLs (>200 chars) must stay within the Text200 column.
    expect(contentHashKey("A", `https://x.com/${"a".repeat(3000)}`)).toMatch(
      /^[0-9a-f]{64}$/u
    );
  });

  it("roundtrips every wire message tag", () => {
    // One sample per WireMessageUnion member: encode → parse must yield a
    // deeply-equal message for every tag the union admits.
    const samples: WireMessage[] = [
      {
        _tag: "clientHello",
        browser: "chrome",
        browserClientId: null,
        extensionId: "ext-1",
        lastAckedBatchId: null,
        pairingToken: "tok",
        profileAlias: "Default",
        protocolVersion: 1,
        v: 1,
      },
      { _tag: "serverHello", deviceName: null, pairingRequired: true, v: 1 },
      { _tag: "pairRequest", deviceName: "dev", pairingToken: "tok", v: 1 },
      {
        _tag: "pairAccepted",
        browserClientId: "bc-1",
        deviceName: "dev",
        v: 1,
      },
      { _tag: "pairRejected", reason: "bad token", v: 1 },
      {
        _tag: "sensorBatch",
        batchId: "b1",
        browserClientId: "bc-1",
        ops: [
          {
            _tag: "created",
            externalId: "e1",
            happenedAt: "2026-01-01T00:00:00.000Z",
            index: 3,
            parentExternalId: "p1",
            title: "T",
            url: null,
          },
          {
            _tag: "moved",
            externalId: "e1",
            happenedAt: "2026-01-01T00:00:00.000Z",
            index: 0,
            parentExternalId: null,
          },
        ],
        v: 1,
      },
      {
        _tag: "sensorBatchAck",
        batchId: "b1",
        ok: true,
        suppressedCount: 2,
        v: 1,
      },
      { _tag: "replayRequest", afterBatchId: "b1", v: 1 },
      {
        _tag: "actuatorBatch",
        batchId: "a1",
        ops: [
          {
            _tag: "create",
            index: null,
            opId: "op-1",
            parentExternalId: null,
            title: "New",
            url: "https://new.example",
          },
          { _tag: "remove", externalId: "e9", opId: "op-2" },
        ],
        originClientId: "bc-1",
        v: 1,
      },
      {
        _tag: "opAck",
        batchId: "a1",
        code: null,
        externalId: "e9",
        message: null,
        ok: false,
        opId: "op-2",
        v: 1,
      },
      { _tag: "ping", t: 1234, v: 1 },
      { _tag: "pong", t: 1234, v: 1 },
    ];
    for (const sample of samples) {
      const parsed = parseFrame(encodeFrame(sample));
      expect(parsed.ok, `tag ${sample._tag} must roundtrip`).toBe(true);
      if (parsed.ok) {
        expect(parsed.value).toStrictEqual(sample);
      }
    }
  });

  it("rejects wrong envelope versions and unknown tags", () => {
    const base = JSON.stringify({
      _tag: "ping",
      t: 1,
      v: 2,
    });
    expect(parseFrame(base).ok).toBe(false);
    expect(parseFrame(JSON.stringify({ _tag: "nope", v: 1 })).ok).toBe(false);
    expect(parseFrame("not json").ok).toBe(false);
  });

  it("computes fixed-length remote state hash keys including the parent", () => {
    const a = remoteStateHashKey("A", "https://x", "9");
    expect(a).toMatch(/^[0-9a-f]{64}$/u);
    expect(remoteStateHashKey("A", "https://x", "9")).toBe(a);
    expect(remoteStateHashKey("A", "https://x", null)).not.toBe(a);
    // Parent participates: same content, different parent, different digest.
    expect(remoteStateHashKey("A", "https://x", "8")).not.toBe(a);
  });
});
