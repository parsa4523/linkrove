import { describe, expect, it } from "vitest";

import { encodeFrame, parseFrame } from "./index.ts";
import type { WireMessage } from "./index.ts";

describe("wire codec", () => {
  it("roundtrips a sensor batch", () => {
    const batch = {
      _tag: "sensorBatch" as const,
      batchId: "b1",
      browser: "chrome" as const,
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

  it("rejects unknown or retired frames", () => {
    expect(parseFrame(JSON.stringify({ _tag: "nope", v: 1 })).ok).toBe(false);
    expect(
      parseFrame(
        JSON.stringify({
          _tag: "actuatorBatch",
          batchId: "b1",
          ops: [],
          originClientId: "c1",
          v: 1,
        })
      ).ok
    ).toBe(false);
  });

  it("roundtrips every wire message tag", () => {
    const samples: WireMessage[] = [
      {
        _tag: "clientHello",
        browser: "chrome",
        browserClientId: null,
        extensionId: "ext-1",
        profileAlias: "prof-1",
        protocolVersion: 1,
        v: 1,
      },
      {
        _tag: "serverHello",
        browserClientId: "bc-1",
        deviceName: "Mac",
        ownerId: "owner-1",
        v: 1,
      },
      {
        _tag: "sensorBatch",
        batchId: "b1",
        browser: "firefox",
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
        ],
        v: 1,
      },
      {
        _tag: "sensorBatchAck",
        batchId: "b1",
        browserClientId: "bc-1",
        ok: true,
        paused: false,
        skippedCount: 0,
        v: 1,
      },
      { _tag: "ping", t: 100, v: 1 },
      { _tag: "pong", t: 100, v: 1 },
    ];
    for (const sample of samples) {
      const parsed = parseFrame(encodeFrame(sample));
      expect(parsed).toEqual({ ok: true, value: sample });
    }
  });
});
