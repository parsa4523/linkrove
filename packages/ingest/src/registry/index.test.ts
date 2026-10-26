// macOS browser source discovery tests against a synthetic HOME fixture,
// plus a read-only smoke test against the real machine.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { listBrowserSources } from "./index.ts";

const newTempHome = (): Promise<string> =>
  mkdtemp(path.join(tmpdir(), "bookmark-home-"));

const writeFixture = async (
  homeDir: string,
  relativePath: string,
  content: string
): Promise<void> => {
  const filePath = path.join(homeDir, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
};

const CHROME_LOCAL_STATE = JSON.stringify({
  profile: { info_cache: { Default: {}, "Profile 1": {} } },
});

const FIREFOX_PROFILES_INI = [
  "[Profile0]",
  "Name=Default",
  "IsRelative=1",
  "Path=Profiles/abc.default-release",
  "",
  "[Install4F96D1932A9448F8]",
  "Default=Profiles/abc.default-release",
  "",
].join("\n");

describe("listBrowserSources", () => {
  it("discovers chromium, firefox and safari sources under a fixture HOME", async () => {
    const home = await newTempHome();
    try {
      await writeFixture(
        home,
        "Library/Application Support/Google/Chrome/Local State",
        CHROME_LOCAL_STATE
      );
      await writeFixture(
        home,
        "Library/Application Support/Google/Chrome/Default/Bookmarks",
        "{}"
      );
      await writeFixture(
        home,
        "Library/Application Support/Google/Chrome/Profile 1/Bookmarks",
        "{}"
      );
      // Skipped profile even though a Bookmarks file exists.
      await writeFixture(
        home,
        "Library/Application Support/Google/Chrome/Guest Profile/Bookmarks",
        "{}"
      );
      // Dir exists but no Bookmarks file: not a source.
      await writeFixture(
        home,
        "Library/Application Support/Google/Chrome/Profile 2/x.txt",
        ""
      );
      await writeFixture(
        home,
        "Library/Application Support/Firefox/profiles.ini",
        FIREFOX_PROFILES_INI
      );
      await writeFixture(
        home,
        "Library/Application Support/Firefox/Profiles/abc.default-release/places.sqlite",
        ""
      );
      await writeFixture(home, "Library/Safari/Bookmarks.plist", "");

      const sources = listBrowserSources(home);

      expect(sources.map((source) => source.id)).toStrictEqual([
        "chrome:Default",
        "chrome:Profile 1",
        "firefox:abc.default-release",
        "safari:default",
      ]);
      expect(sources[0]).toMatchObject({
        bookmarkPath: path.join(
          home,
          "Library/Application Support/Google/Chrome/Default/Bookmarks"
        ),
        browser: "chrome",
        kind: "chromium",
        profile: "Default",
      });
      expect(sources[2]).toMatchObject({
        bookmarkPath: path.join(
          home,
          "Library/Application Support/Firefox/Profiles/abc.default-release/places.sqlite"
        ),
        browser: "firefox",
        kind: "firefox",
      });
      expect(sources[3]).toMatchObject({
        browser: "safari",
        id: "safari:default",
        kind: "safari",
      });
    } finally {
      await rm(home, { force: true, recursive: true });
    }
  });

  it("falls back to directory enumeration when Local State is missing", async () => {
    const home = await newTempHome();
    try {
      await writeFixture(
        home,
        "Library/Application Support/Vivaldi/Default/Bookmarks",
        "{}"
      );
      const sources = listBrowserSources(home);
      expect(sources.map((source) => source.id)).toStrictEqual([
        "vivaldi:Default",
      ]);
    } finally {
      await rm(home, { force: true, recursive: true });
    }
  });

  it("globs Firefox Profiles when profiles.ini is missing", async () => {
    const home = await newTempHome();
    try {
      await writeFixture(
        home,
        "Library/Application Support/Firefox/Profiles/xyz.release/places.sqlite",
        ""
      );
      await writeFixture(
        home,
        "Library/Application Support/Firefox/Profiles/xyz.release/empty",
        ""
      );
      await writeFixture(
        home,
        "Library/Application Support/Firefox/notaprofile/places.sqlite",
        ""
      );
      const sources = listBrowserSources(home);
      expect(sources.map((source) => source.id)).toStrictEqual([
        "firefox:xyz.release",
      ]);
    } finally {
      await rm(home, { force: true, recursive: true });
    }
  });

  it("returns an empty list when no browsers are installed", async () => {
    const home = await newTempHome();
    try {
      expect(listBrowserSources(home)).toStrictEqual([]);
    } finally {
      await rm(home, { force: true, recursive: true });
    }
  });

  it("runs against the real machine without throwing", () => {
    const sources = listBrowserSources();
    for (const source of sources) {
      expect(source.bookmarkPath.length).toBeGreaterThan(0);
      expect(["chromium", "firefox", "safari"]).toContain(source.kind);
      expect(source.id).toBe(`${source.browser}:${source.profile}`);
    }
  });
});
