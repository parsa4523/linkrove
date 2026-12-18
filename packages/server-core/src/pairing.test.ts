import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  computePairingProof,
  decryptPairingPayload,
  derivePairingKeys,
  encodePairingLink,
  encryptPairingPayload,
  formatPairingCode,
  generateEphemeralX25519,
  generatePairingDigits,
  parsePairingInput,
  tokensEqual,
  verifyPairingProof,
} from "./pairing.ts";

describe("pairing crypto and input parser", () => {
  it("derives matching SAS codes and tunnel keys for initiator and responder, and mismatches under MITM", () => {
    const alice = generateEphemeralX25519();
    const bob = generateEphemeralX25519();
    const eve = generateEphemeralX25519();

    const transcript = {
      initiatorCertFingerprint: "a".repeat(64),
      initiatorPeerId: "peer-alice",
      initiatorPubB64: alice.publicKeyB64,
      responderCertFingerprint: "b".repeat(64),
      responderPeerId: "peer-bob",
      responderPubB64: bob.publicKeyB64,
    };

    const aliceKeys = derivePairingKeys({
      peerPublicKeyB64: bob.publicKeyB64,
      privateKey: alice.privateKey,
      transcript,
    });
    const bobKeys = derivePairingKeys({
      peerPublicKeyB64: alice.publicKeyB64,
      privateKey: bob.privateKey,
      transcript,
    });

    expect(aliceKeys.sasCode).toBe(bobKeys.sasCode);
    expect(aliceKeys.sasCode).toMatch(/^\d{4} · \d{4}$/u);
    expect(aliceKeys.tunnelKey.equals(bobKeys.tunnelKey)).toBe(true);

    // MITM substituting a different responder cert fingerprint or ephemeral key produces a different SAS!
    const mitmTranscript = {
      ...transcript,
      responderPubB64: eve.publicKeyB64,
    };
    const aliceMitmKeys = derivePairingKeys({
      peerPublicKeyB64: eve.publicKeyB64,
      privateKey: alice.privateKey,
      transcript: mitmTranscript,
    });
    expect(aliceMitmKeys.sasCode).not.toBe(bobKeys.sasCode);
  });

  it("encrypts and decrypts payloads and verifies secret proofs", () => {
    const alice = generateEphemeralX25519();
    const bob = generateEphemeralX25519();
    const digits = generatePairingDigits();
    const transcript = {
      initiatorCertFingerprint: "1".repeat(64),
      initiatorPeerId: "peer-a",
      initiatorPubB64: alice.publicKeyB64,
      responderCertFingerprint: "2".repeat(64),
      responderPeerId: "peer-b",
      responderPubB64: bob.publicKeyB64,
    };

    const aliceKeys = derivePairingKeys({
      peerPublicKeyB64: bob.publicKeyB64,
      privateKey: alice.privateKey,
      psk: digits,
      transcript,
    });
    const bobKeys = derivePairingKeys({
      peerPublicKeyB64: alice.publicKeyB64,
      privateKey: bob.privateKey,
      psk: digits,
      transcript,
    });

    const proof = computePairingProof({
      secret: digits,
      sharedSecret: aliceKeys.sharedSecret,
      transcript,
    });
    expect(
      verifyPairingProof({
        expectedSecret: digits,
        presentedProof: proof,
        sharedSecret: bobKeys.sharedSecret,
        transcript,
      })
    ).toBe(true);
    expect(
      verifyPairingProof({
        expectedSecret: "00000000",
        presentedProof: proof,
        sharedSecret: bobKeys.sharedSecret,
        transcript,
      })
    ).toBe(false);

    const payloadSchema = Schema.Struct({
      mnemonic: Schema.String,
      ownerId: Schema.String,
    });
    const encrypted = encryptPairingPayload(bobKeys.tunnelKey, {
      mnemonic: "oak river lantern",
      ownerId: "owner-123",
    });
    const decrypted = decryptPairingPayload(
      aliceKeys.tunnelKey,
      encrypted,
      Schema.decodeUnknownSync(payloadSchema)
    );
    expect(decrypted).toEqual({
      mnemonic: "oak river lantern",
      ownerId: "owner-123",
    });
    expect(tokensEqual("secret-a", "secret-a")).toBe(true);
    expect(tokensEqual("secret-a", "secret-b")).toBe(false);
  });

  it("encodes and parses pairing links, 8-digit codes, and relay URLs", () => {
    const link = encodePairingLink({
      certFingerprint: "AB:CD:".repeat(16),
      deviceName: "My Mac",
      endpoints: ["wss://192.168.1.42:49872"],
      peerId: "peer-1",
      sessionId: "sess-1",
      token: "tok-1",
      v: 1,
    });
    expect(link.startsWith("linkrove://pair/v1#")).toBe(true);
    const parsedLink = parsePairingInput(link);
    expect(parsedLink.kind).toBe("link");
    if (parsedLink.kind === "link") {
      expect(parsedLink.payload.peerId).toBe("peer-1");
      expect(parsedLink.payload.certFingerprint).toBe("abcd".repeat(16));
    }

    expect(parsePairingInput(formatPairingCode("48297104"))).toEqual({
      digits: "48297104",
      kind: "code",
    });
    expect(parsePairingInput("4829-7104")).toEqual({
      digits: "48297104",
      kind: "code",
    });
    expect(
      parsePairingInput("ws://linux-box.tailnet-example.ts.net:49872")
    ).toEqual({
      kind: "url",
      url: "ws://linux-box.tailnet-example.ts.net:49872",
    });
    expect(parsePairingInput("not valid input").kind).toBe("invalid");
  });

  it("rejects tampered ciphertext, short GCM tags, bad IV length, and wrong keys", () => {
    const alice = generateEphemeralX25519();
    const bob = generateEphemeralX25519();
    const eve = generateEphemeralX25519();
    const transcript = {
      initiatorCertFingerprint: "1".repeat(64),
      initiatorPeerId: "peer-a",
      initiatorPubB64: alice.publicKeyB64,
      responderCertFingerprint: "2".repeat(64),
      responderPeerId: "peer-b",
      responderPubB64: bob.publicKeyB64,
    };
    const aliceKeys = derivePairingKeys({
      peerPublicKeyB64: bob.publicKeyB64,
      privateKey: alice.privateKey,
      transcript,
    });
    const wrongKeys = derivePairingKeys({
      peerPublicKeyB64: bob.publicKeyB64,
      privateKey: eve.privateKey,
      transcript,
    });
    const payloadSchema = Schema.Struct({ secret: Schema.String });
    const decode = Schema.decodeUnknownSync(payloadSchema);
    const encrypted = encryptPairingPayload(aliceKeys.tunnelKey, {
      secret: "top-secret",
    });
    const parsed = JSON.parse(encrypted) as {
      ct: string;
      iv: string;
      tag: string;
    };

    // Wrong key
    expect(() =>
      decryptPairingPayload(wrongKeys.tunnelKey, encrypted, decode)
    ).toThrow();

    // Tampered ciphertext
    const ctBuf = Buffer.from(parsed.ct, "base64url");
    ctBuf[0] = (ctBuf[0] ?? 0) === 0 ? 1 : 0;
    expect(() =>
      decryptPairingPayload(
        aliceKeys.tunnelKey,
        JSON.stringify({ ...parsed, ct: ctBuf.toString("base64url") }),
        decode
      )
    ).toThrow();

    // Truncated 4-byte GCM tag
    const shortTag = Buffer.from(parsed.tag, "base64url")
      .subarray(0, 4)
      .toString("base64url");
    expect(() =>
      decryptPairingPayload(
        aliceKeys.tunnelKey,
        JSON.stringify({ ...parsed, tag: shortTag }),
        decode
      )
    ).toThrow("Invalid AES-GCM auth tag length");

    // Wrong IV length
    const shortIv = Buffer.from(parsed.iv, "base64url")
      .subarray(0, 8)
      .toString("base64url");
    expect(() =>
      decryptPairingPayload(
        aliceKeys.tunnelKey,
        JSON.stringify({ ...parsed, iv: shortIv }),
        decode
      )
    ).toThrow("Invalid AES-GCM IV length");
  });

  it("prevents transcript collisions when peerIds contain pipe delimiters", () => {
    const alice = generateEphemeralX25519();
    const bob = generateEphemeralX25519();
    const fpA = "a".repeat(64);
    const fpB = "b".repeat(64);

    const t1 = {
      initiatorCertFingerprint: fpA,
      initiatorPeerId: `peer|${fpA}`,
      initiatorPubB64: alice.publicKeyB64,
      responderCertFingerprint: fpB,
      responderPeerId: "bob",
      responderPubB64: bob.publicKeyB64,
    };
    const t2 = {
      initiatorCertFingerprint: fpA,
      initiatorPeerId: "peer",
      initiatorPubB64: `${fpA}|${alice.publicKeyB64}`,
      responderCertFingerprint: fpB,
      responderPeerId: "bob",
      responderPubB64: bob.publicKeyB64,
    };
    const k1 = derivePairingKeys({
      peerPublicKeyB64: bob.publicKeyB64,
      privateKey: alice.privateKey,
      transcript: t1,
    });
    const k2 = derivePairingKeys({
      peerPublicKeyB64: bob.publicKeyB64,
      privateKey: alice.privateKey,
      transcript: t2,
    });
    expect(k1.tunnelKey.equals(k2.tunnelKey)).toBe(false);
  });

  it("rejects invalid pairing links in parsePairingInput", () => {
    const base = {
      certFingerprint: "ab".repeat(32),
      deviceName: "Mac",
      endpoints: ["wss://192.168.1.10:49872"],
      peerId: "peer-1",
      sessionId: "sess-1",
      token: "tok-1",
      v: 1 as const,
    };

    // Too many endpoints (> 16)
    const tooManyEndpoints = encodePairingLink({
      ...base,
      endpoints: Array.from(
        { length: 17 },
        (_, i) => `wss://192.168.1.${String(i + 1)}:49872`
      ),
    });
    expect(parsePairingInput(tooManyEndpoints).kind).toBe("invalid");

    // Non-TLS endpoint URL
    const httpEndpoint = encodePairingLink({
      ...base,
      endpoints: ["http://192.168.1.10:49872"],
    });
    expect(parsePairingInput(httpEndpoint).kind).toBe("invalid");

    // Non-URL endpoint
    const badEndpoint = encodePairingLink({
      ...base,
      endpoints: ["not-a-url"],
    });
    expect(parsePairingInput(badEndpoint).kind).toBe("invalid");

    // Invalid (non-hex) fingerprint
    const badFp = encodePairingLink({
      ...base,
      certFingerprint: "z".repeat(64),
    });
    expect(parsePairingInput(badFp).kind).toBe("invalid");

    // Short fingerprint
    const shortFp = encodePairingLink({
      ...base,
      certFingerprint: "abcd",
    });
    expect(parsePairingInput(shortFp).kind).toBe("invalid");
  });
});
