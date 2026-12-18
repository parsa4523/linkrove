// Pure + layer tests for the Config service (ports, derived paths).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { Config, envPort, makeConfigLayer } from "./config.ts";

const makeTmpDir = (): string =>
  mkdtempSync(path.join(tmpdir(), "linkrove-config-"));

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
    expect(envPort("5000abc", 49_871)).toBe(49_871);
    expect(envPort("5000.5", 49_871)).toBe(49_871);
    expect(envPort("-1", 49_871)).toBe(49_871);
    expect(envPort("", 49_871)).toBe(49_871);
  });
});

describe("makeConfigLayer", () => {
  it("exposes protocol-default ports and derived paths", async () => {
    const dir = makeTmpDir();
    try {
      await runWithConfig(
        dir,
        Effect.gen(function* named() {
          const config = yield* Config;
          expect(config.deviceName).toBe("test-device");
          expect(config.ports.extension).toBe(49_871);
          expect(config.ports.relay).toBe(49_872);
          expect(config.paths.cacheDbPath).toBe(
            path.join(dir, "desktop-cache.db")
          );
          expect(config.paths.pairedClientsPath).toBe(
            path.join(dir, "paired-clients.json")
          );
        })
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
