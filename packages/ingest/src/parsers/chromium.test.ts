// Chromium Bookmarks JSON golden fixture + parse contract tests.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ParseError,
  parseChromium,
  parseChromiumWithChecksum,
} from "./index.ts";

const fixturePath = fileURLToPath(
  new URL("fixtures/chromium-bookmarks.json", import.meta.url)
);

const CHROME_EPOCH_MS = 11_644_473_600_000;

describe("parseChromium", () => {
  it("walks roots recursively with guids, parents, indexes and dates", async () => {
    const nodes = await parseChromium(fixturePath);

    // 3 roots + 1 bar collection + 1 collection + 1 nested bookmark.
    expect(nodes.length).toBe(6);

    const bar = nodes.at(0);
    expect(bar).toMatchObject({
      externalId: "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
      index: 0,
      kind: "collection",
      parentExternalId: null,
      title: "Bookmarks bar",
      url: null,
    });

    const example = nodes.at(1);
    expect(example).toMatchObject({
      externalId: "aaaa1111-0000-4000-8000-000000000001",
      index: 0,
      kind: "bookmark",
      parentExternalId: "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
      title: "Example",
      url: "https://example.com/",
    });
    // 13350000000000000 micros since 1601 -> unix ms.
    expect(example?.dateAdded).toBe(13_350_000_000_000 - CHROME_EPOCH_MS);

    const work = nodes.at(2);
    expect(work).toMatchObject({
      externalId: "bbbb2222-0000-4000-8000-000000000001",
      index: 1,
      kind: "collection",
      parentExternalId: "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
      title: "Work",
    });

    const docs = nodes.at(3);
    expect(docs).toMatchObject({
      externalId: "aaaa1111-0000-4000-8000-000000000002",
      index: 0,
      kind: "bookmark",
      parentExternalId: "bbbb2222-0000-4000-8000-000000000001",
      title: "Docs",
      url: "https://docs.example.com/guide",
    });

    const other = nodes.at(4);
    expect(other).toMatchObject({
      parentExternalId: null,
      title: "Other bookmarks",
    });
    const synced = nodes.at(5);
    expect(synced).toMatchObject({
      parentExternalId: null,
      title: "Mobile bookmarks",
    });
  });

  it("verifies the bookmark_codec.md5 checksum of the golden fixture", async () => {
    const result = await parseChromiumWithChecksum(fixturePath);
    expect(result.checksumMatch).toBe(true);
    expect(result.nodes.length).toBe(6);
  });

  it("reports null for files without a checksum field", async () => {
    const tempDir = await mkdtemp(
      path.join(tmpdir(), "bookmark-chromium-test-")
    );
    const filePath = path.join(tempDir, "Bookmarks");
    try {
      const fixture = await readFile(fixturePath, "utf-8");
      const withoutChecksum = JSON.stringify({
        ...JSON.parse(fixture),
        checksum: undefined,
      });
      await writeFile(filePath, withoutChecksum);
      const result = await parseChromiumWithChecksum(filePath);
      expect(result.checksumMatch).toBeNull();
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("rejects unreadable or malformed files with a tagged ParseError", async () => {
    const missing = parseChromium(
      path.join(tmpdir(), "bookmark-does-not-exist")
    );
    await expect(missing).rejects.toMatchObject({
      _tag: "ParseError",
      reason: "invalidFormat",
    });

    const tempDir = await mkdtemp(
      path.join(tmpdir(), "bookmark-chromium-test-")
    );
    const filePath = path.join(tempDir, "Bookmarks");
    try {
      await writeFile(filePath, "not json at all");
      const malformed = parseChromium(filePath);
      await expect(malformed).rejects.toBeInstanceOf(ParseError);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
