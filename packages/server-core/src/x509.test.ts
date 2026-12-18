import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";

import { describe, expect, it } from "vitest";

import {
  certFingerprintFromDer,
  certFingerprintFromPem,
  fingerprintsMatch,
  formatFingerprint,
  generateSelfSignedCert,
} from "./x509.ts";

describe("x509 self-signed certificate", () => {
  it("generates a valid ECDSA X.509 v3 certificate verifiable with TLS", async () => {
    const identity = generateSelfSignedCert("linkrove-test");
    const cert = new X509Certificate(identity.certPem);
    expect(cert.subject).toContain("CN=linkrove-test");
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(identity.fingerprint).toHaveLength(64);
    expect(certFingerprintFromPem(identity.certPem)).toBe(identity.fingerprint);
    expect(certFingerprintFromDer(cert.raw)).toBe(identity.fingerprint);
    expect(
      fingerprintsMatch(
        identity.fingerprint,
        formatFingerprint(identity.fingerprint)
      )
    ).toBe(true);

    const server = https.createServer(
      { cert: identity.certPem, key: identity.keyPem },
      (_req, res) => {
        res.writeHead(200);
        res.end("ok");
      }
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const req = https.get({
        host: "127.0.0.1",
        port,
        rejectUnauthorized: false,
      });
      const [res] = (await once(req, "response")) as [IncomingMessage];
      const tlsSocket = res.socket as TLSSocket;
      const peerCert = tlsSocket.getPeerCertificate(true);
      const peerFp =
        peerCert.raw === undefined ? "" : certFingerprintFromDer(peerCert.raw);
      const chunks: Buffer[] = [];
      for await (const chunk of res) {
        chunks.push(
          Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as ArrayBuffer)
        );
      }
      const body = Buffer.concat(chunks).toString("utf-8");

      expect(body).toBe("ok");
      expect(fingerprintsMatch(peerFp, identity.fingerprint)).toBe(true);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("rejects non-hex 64-char inputs, mixed valid/invalid inputs, and mismatches in fingerprintsMatch", () => {
    const validA = "a".repeat(64);
    const validB = "b".repeat(64);
    const nonHex = "g".repeat(64);
    const partialNonHex = `${"a".repeat(62)}zz`;

    expect(fingerprintsMatch(validA, validA)).toBe(true);
    expect(fingerprintsMatch(validA, validB)).toBe(false);
    expect(fingerprintsMatch(nonHex, nonHex)).toBe(false);
    expect(fingerprintsMatch(partialNonHex, partialNonHex)).toBe(false);
    expect(fingerprintsMatch(validA, nonHex)).toBe(false);
    expect(fingerprintsMatch(nonHex, validA)).toBe(false);
    expect(fingerprintsMatch(validA, partialNonHex)).toBe(false);
    expect(fingerprintsMatch("", "")).toBe(false);
    expect(fingerprintsMatch("a".repeat(63), "a".repeat(63))).toBe(false);
  });

  it("encodes post-2050 certificate validity dates using ASN.1 GeneralizedTime", () => {
    const notBefore = new Date("2050-01-01T00:00:00.000Z");
    const notAfter = new Date("2060-06-15T12:30:45.000Z");
    const identity = generateSelfSignedCert("linkrove-future", {
      notAfter,
      notBefore,
    });
    const cert = new X509Certificate(identity.certPem);
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(new Date(cert.validFrom).toISOString()).toBe(
      "2050-01-01T00:00:00.000Z"
    );
    expect(new Date(cert.validTo).toISOString()).toBe(
      "2060-06-15T12:30:45.000Z"
    );
  });
});
