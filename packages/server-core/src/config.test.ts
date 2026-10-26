// Pure + layer tests for the Config service (token lifecycle, relay flag).
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  Config,
  envPort,
  generateToken,
  isValidTokenFormat,
  makeConfigLayer,
  tokenMatches,
} from "./config.ts";

const makeTmpDir = (): string =>
  mkdtempSync(path.join(tmpdir(), "bookmark-config-"));

const runWithConfig = async (
  dir: string,
  program: Effect.Effect<void, unknown, Config>
): Promise<void> => {
  await Effect.runPromise(
    Effect.provide(
      program,
      makeConfigLayer({ deviceName: "test-device", userDataDir: dir })
    )
  );
};

describe("envPort", () => {
  it("falls back when the env value is missing", () => {
    expect(envPort(undefined, 49_871)).toBe(49_871);
  });

  it("parses in-range values", () => {
    expect(envPort("5000", 49_871)).toBe(5000);
  });

  it("falls back on out-of-range or non-numeric values", () => {
    expect(envPort("0", 49_871)).toBe(49_871);
    expect(envPort("70000", 49_871)).toBe(49_871);
    expect(envPort("abc", 49_871)).toBe(49_871);
  });
});

describe("generateToken", () => {
  it("produces 64 lowercase hex characters", () => {
    const token = generateToken();
    expect(token).toHaveLength(64);
    expect(isValidTokenFormat(token)).toBe(true);
  });

  it("produces distinct tokens", () => {
    expect(generateToken()).not.toBe(generateToken());
  });
});

describe("isValidTokenFormat", () => {
  it("rejects non-hex or wrong-length tokens", () => {
    expect(isValidTokenFormat("")).toBe(false);
    expect(isValidTokenFormat("zz".repeat(32))).toBe(false);
    expect(isValidTokenFormat("a".repeat(63))).toBe(false);
    expect(isValidTokenFormat("A".repeat(64))).toBe(false);
  });
});

describe("tokenMatches", () => {
  it("accepts only exact equal tokens", () => {
    const token = generateToken();
    expect(tokenMatches(token, token)).toBe(true);
    expect(tokenMatches(`${token}1`, token)).toBe(false);
    expect(tokenMatches("", token)).toBe(false);
  });
});

describe("makeConfigLayer", () => {
  it("creates and re-reads the pairing token, then rotates it", async () => {
    const dir = makeTmpDir();
    try {
      await runWithConfig(
        dir,
        Effect.gen(function* named() {
          const config = yield* Config;
          const token = yield* config.getToken();
          expect(isValidTokenFormat(token)).toBe(true);
          expect(existsSync(path.join(dir, "pairing-token"))).toBe(true);
          expect(yield* config.getToken()).toBe(token);
          const rotated = yield* config.rotateToken();
          expect(rotated).not.toBe(token);
          expect(yield* config.getToken()).toBe(rotated);
          expect(config.deviceName).toBe("test-device");
        })
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("toggles the relay-enabled flag file", async () => {
    const dir = makeTmpDir();
    try {
      await runWithConfig(
        dir,
        Effect.gen(function* named() {
          const config = yield* Config;
          expect(yield* config.isRelayEnabled()).toBe(false);
          yield* config.setRelayEnabled(true);
          expect(yield* config.isRelayEnabled()).toBe(true);
          expect(
            readFileSync(config.paths.relayEnabledFlagPath, "utf-8").length
          ).toBeGreaterThan(0);
          yield* config.setRelayEnabled(false);
          expect(yield* config.isRelayEnabled()).toBe(false);
        })
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("exposes protocol-default ports and derived paths", async () => {
    const dir = makeTmpDir();
    try {
      await runWithConfig(
        dir,
        Effect.gen(function* named() {
          const config = yield* Config;
          expect(config.ports.extension).toBe(49_871);
          expect(config.ports.relay).toBe(49_872);
          expect(config.paths.relayDataDir).toBe(path.join(dir, "relay-data"));
          expect(config.paths.relayDbPath).toBe(
            path.join(dir, "relay-data", "relay.db")
          );
          expect(config.paths.pairedClientsPath).toBe(
            path.join(dir, "paired-clients.json")
          );
          expect(config.paths.sourcesConfigPath).toBe(
            path.join(dir, "sources.json")
          );
        })
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
