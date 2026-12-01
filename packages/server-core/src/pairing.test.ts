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
    expect(parsePairingInput("ws://linux-box.tailnet-example.ts.net:49872")).toEqual({
      kind: "url",
      url: "ws://linux-box.tailnet-example.ts.net:49872",
    });
    expect(parsePairingInput("not valid input").kind).toBe("invalid");
  });
});
