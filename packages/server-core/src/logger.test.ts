import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  LOG_FILE_NAME,
  LOG_RETENTION_FILES,
  formatLine,
  makeLogger,
  rotateLogs,
} from "./logger.ts";

let cleanupDir: string | null = null;

afterEach(() => {
  if (cleanupDir !== null) {
    rmSync(cleanupDir, { force: true, recursive: true });
    cleanupDir = null;
  }
});

describe("logger", () => {
  it("measures UTF-8 byte length accurately when triggering rotation", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bookmark-logger-"));
    cleanupDir = dir;

    // Each emoji is 2 UTF-16 code units (.length = 2) but 4 UTF-8 bytes.
    const emojiChunk = "🚀".repeat(20);
    const sampleLine = `${formatLine("info", emojiChunk)}\n`;
    const byteLen = Buffer.byteLength(sampleLine, "utf-8");
    const charLen = sampleLine.length;
    expect(byteLen).toBeGreaterThan(charLen);

    // Choose maxBytes strictly between 2 * charLen and 2 * byteLen so rotation
    // only fires if UTF-8 byte length is used instead of string .length.
    const maxBytes = charLen * 2 + 4;
    expect(maxBytes).toBeLessThan(byteLen * 2);

    const logger = makeLogger(dir, { maxBytes, retentionFiles: 3 });
    logger.info(emojiChunk);
    expect(existsSync(path.join(dir, "main.1.log"))).toBe(false);

    logger.info(emojiChunk);
    expect(existsSync(path.join(dir, "main.1.log"))).toBe(true);
    expect(statSync(path.join(dir, LOG_FILE_NAME)).size).toBeLessThanOrEqual(
      maxBytes
    );
  });

  it("honors LOG_RETENTION_FILES across multiple rotations", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bookmark-logger-ret-"));
    cleanupDir = dir;

    const logger = makeLogger(dir, {
      maxBytes: 120,
      retentionFiles: LOG_RETENTION_FILES,
    });
    for (let i = 0; i < 6; i += 1) {
      logger.info(`entry-${String(i)}-${"x".repeat(60)}`);
    }

    expect(existsSync(path.join(dir, LOG_FILE_NAME))).toBe(true);
    expect(existsSync(path.join(dir, "main.1.log"))).toBe(true);
    expect(existsSync(path.join(dir, "main.2.log"))).toBe(true);
    expect(existsSync(path.join(dir, "main.3.log"))).toBe(false);

    rotateLogs(dir, 4);
    expect(existsSync(path.join(dir, "main.3.log"))).toBe(true);
  });

  it("handles unserializable details and null directory without throwing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "bookmark-logger-circ-"));
    cleanupDir = dir;

    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const logger = makeLogger(dir);
    expect(() => logger.warn("circular", circular)).not.toThrow();
    const content = readFileSync(path.join(dir, LOG_FILE_NAME), "utf-8");
    expect(content).toContain("[unserializable details]");

    const nullLogger = makeLogger(null);
    expect(() => nullLogger.debug("console-only")).not.toThrow();
  });
});
