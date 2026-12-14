import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { loadOrCreateSyncIdentity, writeSyncState } from "./sync-identity.ts";

let cleanupDir: string | null = null;

afterEach(() => {
  if (cleanupDir !== null) {
    rmSync(cleanupDir, { force: true, recursive: true });
    cleanupDir = null;
  }
});

describe("sync-identity", () => {
  it("creates, persists with 0600 mode, and reloads identity cleanly", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bookmark-sync-id-"));
    cleanupDir = dir;
    const filePath = path.join(dir, "sync-state.json");

    const created = loadOrCreateSyncIdentity(filePath);
    expect(created.fingerprint).toHaveLength(64);
    expect(created.state.peerId.length).toBeGreaterThan(0);

    if (process.platform !== "win32") {
      // oxlint-disable-next-line no-bitwise -- POSIX file mode mask
      const mode = statSync(filePath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    const reloaded = loadOrCreateSyncIdentity(filePath);
    expect(reloaded.state.peerId).toBe(created.state.peerId);
    expect(reloaded.fingerprint).toBe(created.fingerprint);

    writeSyncState(filePath, {
      ...reloaded.state,
      settings: { mdnsEnabled: false, tailscaleEnabled: true },
    });
    expect(loadOrCreateSyncIdentity(filePath).state.settings.mdnsEnabled).toBe(
      false
    );
  });

  it("backs up corrupt sync-state.json and warns instead of silently wiping", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bookmark-sync-corrupt-"));
    cleanupDir = dir;
    const filePath = path.join(dir, "sync-state.json");
    writeFileSync(filePath, "{broken json", "utf-8");

    const warnings: { details: Record<string, unknown>; message: string }[] =
      [];
    const recovered = loadOrCreateSyncIdentity(filePath, (message, details) => {
      warnings.push({ details, message });
    });

    expect(recovered.fingerprint).toHaveLength(64);
    expect(warnings).toHaveLength(1);
    const files = readdirSync(dir);
    const backup = files.find((name) =>
      name.startsWith("sync-state.json.corrupt-")
    );
    expect(backup).toBeDefined();
    expect(readFileSync(path.join(dir, backup ?? ""), "utf-8")).toBe(
      "{broken json"
    );
  });
});
