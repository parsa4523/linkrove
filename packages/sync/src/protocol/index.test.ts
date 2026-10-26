import { describe, expect, it } from "vitest";

import { PUSH_REJECT, encodeFrame, parseFrame } from "./index.ts";
import type {
  EncodedEvent,
  Hello,
  HelloAck,
  Notify,
  ProtocolError,
  PullBatch,
  PullRequest,
  PushAck,
  PushBatch,
  SyncFrame,
  SyncPing,
  SyncPong,
} from "./index.ts";

const event = (seqNum: number): EncodedEvent => ({
  args: { id: `n${seqNum}`, text: "Example" },
  clientId: "client-1",
  name: "bookmarkUpserted-v1",
  parentSeqNum: seqNum - 1,
  seqNum,
  sessionId: "session-1",
});

describe("sync protocol codec", () => {
  it("roundtrips Hello with and without token", () => {
    const paired: Hello = {
      _tag: "hello",
      clientId: "client-1",
      storeId: "bookmarks",
      token: "pair-token",
    };
    const anonymous: Hello = {
      _tag: "hello",
      clientId: "client-1",
      storeId: "bookmarks",
      token: null,
    };
    for (const frame of [paired, anonymous]) {
      const parsed = parseFrame(encodeFrame(frame));
      expect(parsed).toEqual({ ok: true, value: frame });
    }
  });

  it("roundtrips HelloAck", () => {
    const frame: HelloAck = { _tag: "helloAck", backendId: "uuid-1", head: 42 };
    expect(parseFrame(encodeFrame(frame))).toEqual({ ok: true, value: frame });
  });

  it("roundtrips PushBatch and PushAck (both ok and rejected)", () => {
    const batch: PushBatch = {
      _tag: "pushBatch",
      events: [event(1), event(2)],
    };
    const accepted: PushAck = {
      _tag: "pushAck",
      backendId: "uuid-1",
      head: 2,
      ok: true,
      reason: null,
    };
    const rejected: PushAck = {
      _tag: "pushAck",
      backendId: "uuid-1",
      head: 5,
      ok: false,
      reason: PUSH_REJECT.ahead,
    };
    const frames: SyncFrame[] = [batch, accepted, rejected];
    for (const frame of frames) {
      expect(parseFrame(encodeFrame(frame))).toEqual({
        ok: true,
        value: frame,
      });
    }
  });

  it("roundtrips PullRequest and PullBatch", () => {
    const request: PullRequest = { _tag: "pullRequest", cursor: null };
    const requestWithCursor: PullRequest = { _tag: "pullRequest", cursor: 7 };
    const batch: PullBatch = {
      _tag: "pullBatch",
      events: [event(8), event(9)],
      hasMore: true,
    };
    const frames: SyncFrame[] = [request, requestWithCursor, batch];
    for (const frame of frames) {
      expect(parseFrame(encodeFrame(frame))).toEqual({
        ok: true,
        value: frame,
      });
    }
  });

  it("roundtrips Notify, SyncPing and SyncPong", () => {
    const notify: Notify = { _tag: "notify", head: 12 };
    const ping: SyncPing = { _tag: "syncPing", t: 1_725_000_000_000 };
    const pong: SyncPong = { _tag: "syncPong", t: 1_725_000_000_000 };
    const frames: SyncFrame[] = [notify, ping, pong];
    for (const frame of frames) {
      expect(parseFrame(encodeFrame(frame))).toEqual({
        ok: true,
        value: frame,
      });
    }
  });

  it("roundtrips ProtocolError", () => {
    const frame: ProtocolError = {
      _tag: "protocolError",
      reason: "auth-rejected",
    };
    expect(parseFrame(encodeFrame(frame))).toEqual({ ok: true, value: frame });
  });

  it("rejects unknown frames", () => {
    expect(parseFrame(JSON.stringify({ _tag: "nope" })).ok).toBe(false);
    expect(parseFrame(JSON.stringify({ _tag: "hello", extra: true })).ok).toBe(
      false
    );
    expect(parseFrame("not json at all").ok).toBe(false);
  });

  it("rejects EncodedEvent with non-integer seqNums", () => {
    const raw = JSON.stringify({
      _tag: "pushBatch",
      events: [{ ...event(1), seqNum: 1.5 }],
    });
    expect(parseFrame(raw).ok).toBe(false);
  });
});
