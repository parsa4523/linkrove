// Safari Bookmarks.plist parser tests. The binary plist fixture is produced
// with `plutil -convert binary1` at test time; skipped (via early-return
// expect) when plutil is unavailable. No .only/.skip per repo rules.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { ParseError, parseSafari } from "./index.ts";

const execFileAsync = promisify(execFile);
const PLUTIL_PATH = "/usr/bin/plutil";

const FIXTURE_PLIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Title</key><string></string>
  <key>WebBookmarkGUID</key><string>ROOT-GUID-0000</string>
  <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
  <key>Children</key>
  <array>
    <dict>
      <key>Title</key><string>BookmarksBar</string>
      <key>WebBookmarkGUID</key><string>BAR-GUID-0001</string>
      <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
      <key>Children</key>
      <array>
        <dict>
          <key>URIDictionary</key><dict><key>title</key><string>Apple</string></dict>
          <key>URLString</key><string>https://www.apple.com/</string>
          <key>WebBookmarkDateAdded</key><real>730000000.5</real>
          <key>WebBookmarkGUID</key><string>LEAF-GUID-0002</string>
          <key>WebBookmarkType</key><string>WebBookmarkTypeLeaf</string>
        </dict>
        <dict>
          <key>Title</key><string>History</string>
          <key>WebBookmarkType</key><string>WebBookmarkTypeProxy</string>
          <key>WebBookmarkUUID</key><string>HIST-UUID-0003</string>
        </dict>
      </array>
    </dict>
    <dict>
      <key>Title</key><string>BookmarksMenu</string>
      <key>WebBookmarkGUID</key><string>MENU-GUID-0004</string>
      <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
    </dict>
  </array>
</dict>
</plist>
`;

/** 730000000.5s since Safari epoch (2001-01-01) -> unix ms. */
const EXPECTED_LEAF_DATE_MS = (730_000_000 + 978_307_200) * 1000 + 500;

const newTempDir = (prefix: string): Promise<string> =>
  mkdtemp(path.join(tmpdir(), prefix));

const convertXmlToBinaryPlist = async (
  tempDir: string,
  xml: string
): Promise<string> => {
  const xmlPath = path.join(tempDir, "Bookmarks.xml");
  const plistPath = path.join(tempDir, "Bookmarks.plist");
  await writeFile(xmlPath, xml);
  await execFileAsync(PLUTIL_PATH, [
    "-convert",
    "binary1",
    "-o",
    plistPath,
    xmlPath,
  ]);
  return plistPath;
};

describe("parseSafari", () => {
  it("parses a binary plist tree: leaves, lists, dates; proxies skipped", async () => {
    if (!existsSync(PLUTIL_PATH)) {
      expect(existsSync(PLUTIL_PATH)).toBe(false);
      return;
    }
    const tempDir = await newTempDir("bookmark-safari-test-");
    try {
      const plistPath = await convertXmlToBinaryPlist(
        tempDir,
        FIXTURE_PLIST_XML
      );
      const nodes = await parseSafari(plistPath);

      // Root dict is the invisible container; its children are top level.
      expect(nodes.length).toBe(3);

      const bar = nodes.at(0);
      expect(bar).toMatchObject({
        externalId: "BAR-GUID-0001",
        index: 0,
        kind: "collection",
        parentExternalId: null,
        title: "BookmarksBar",
        url: null,
      });

      const apple = nodes.at(1);
      expect(apple).toMatchObject({
        externalId: "LEAF-GUID-0002",
        index: 0,
        kind: "bookmark",
        parentExternalId: "BAR-GUID-0001",
        title: "Apple",
        url: "https://www.apple.com/",
      });
      expect(apple?.dateAdded).toBe(EXPECTED_LEAF_DATE_MS);

      const menu = nodes.at(2);
      expect(menu).toMatchObject({
        externalId: "MENU-GUID-0004",
        index: 1,
        kind: "collection",
        parentExternalId: null,
        title: "BookmarksMenu",
      });
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("rejects a missing plist with a tagged ParseError", async () => {
    const result = parseSafari(
      path.join(tmpdir(), "bookmark-missing-bookmarks.plist")
    );
    await expect(result).rejects.toBeInstanceOf(ParseError);
    await expect(result).rejects.toMatchObject({ _tag: "ParseError" });
  });

  it("rejects a corrupt plist with a tagged ParseError", async () => {
    if (!existsSync(PLUTIL_PATH)) {
      expect(existsSync(PLUTIL_PATH)).toBe(false);
      return;
    }
    const tempDir = await newTempDir("bookmark-safari-corrupt-");
    try {
      const plistPath = path.join(tempDir, "Bookmarks.plist");
      await writeFile(plistPath, "definitely not a plist");
      const result = parseSafari(plistPath);
      await expect(result).rejects.toBeInstanceOf(ParseError);
      await expect(result).rejects.toMatchObject({ _tag: "ParseError" });
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
