import { Exit, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  EMPTY_PAGE_METADATA,
  PageMetadataSchema,
  RichPageMetadataSchema,
  encodeFrame,
  parseFrame,
} from "./index.ts";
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

  it("rejects invalid JSON, wrong envelope version, and non-integer fields", () => {
    const invalidJson = parseFrame("{not valid json");
    expect(invalidJson.ok).toBe(false);
    if (!invalidJson.ok) {
      expect(invalidJson.error.length).toBeGreaterThan(0);
    }

    expect(parseFrame(JSON.stringify({ _tag: "ping", t: 100, v: 2 })).ok).toBe(
      false
    );
    expect(
      parseFrame(
        JSON.stringify({
          _tag: "sensorBatchAck",
          batchId: "b1",
          browserClientId: "bc-1",
          ok: true,
          skippedCount: 1.5,
          v: 1,
        })
      ).ok
    ).toBe(false);
    expect(
      parseFrame(
        JSON.stringify({
          _tag: "clientHello",
          browser: "chrome",
          browserClientId: null,
          extensionId: "ext-1",
          profileAlias: "prof-1",
          protocolVersion: 1.2,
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

describe("page metadata schemas", () => {
  const decodeRich = Schema.decodeUnknownExit(RichPageMetadataSchema);
  const decodePage = Schema.decodeUnknownExit(PageMetadataSchema);

  it("validates RichPageMetadataSchema and rejects invalid shapes", () => {
    const valid = {
      authorAvatar: "https://example.com/a.png",
      authorHandle: "@alice",
      authorName: "Alice",
      duration: "03:45",
      forks: 12,
      language: "TypeScript",
      mediaImages: ["https://example.com/1.png"],
      price: "$9.99",
      stars: 420,
      text: "Hello world",
    };
    expect(Exit.isSuccess(decodeRich(valid))).toBe(true);
    expect(Exit.isFailure(decodeRich({ ...valid, stars: Number.NaN }))).toBe(
      true
    );
    expect(Exit.isFailure(decodeRich({ ...valid, mediaImages: "nope" }))).toBe(
      true
    );
  });

  it("validates PageMetadataSchema with optional rich field and EMPTY_PAGE_METADATA", () => {
    expect(Exit.isSuccess(decodePage(EMPTY_PAGE_METADATA))).toBe(true);
    expect(
      Exit.isSuccess(
        decodePage({
          description: "Desc",
          image: null,
          logo: null,
          title: "Title",
        })
      )
    ).toBe(true);
    expect(
      Exit.isFailure(
        decodePage({
          description: 123,
          image: null,
          logo: null,
          title: "Title",
        })
      )
    ).toBe(true);
  });
});
