// macOS browser bookmark-source discovery. Pure reads; missing paths are
// skipped, never thrown.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import type { BrowserSource } from "../types.ts";

export type { BrowserSource, SourceKind } from "../types.ts";

/** app-support subdirectories for the chromium family, in probe order. */
const CHROMIUM_APPS: readonly { appDir: string; browser: string }[] = [
  { appDir: "Google/Chrome", browser: "chrome" },
  { appDir: "Chromium", browser: "chromium" },
  { appDir: "BraveSoftware/Brave-Browser", browser: "brave" },
  { appDir: "Microsoft Edge", browser: "edge" },
  { appDir: "Vivaldi", browser: "vivaldi" },
];

const SKIPPED_CHROMIUM_PROFILES: ReadonlySet<string> = new Set([
  "Guest Profile",
  "System Profile",
]);

/** Arc nests its chromium user-data dir under "Arc/User Data". */
const ARC_USER_DATA_DIR = "Arc";

const localStateProfiles = (userDataDir: string): string[] => {
  const localStatePath = path.join(userDataDir, "Local State");
  if (!existsSync(localStatePath)) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(localStatePath, "utf-8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("profile" in parsed)
    ) {
      return [];
    }
    const profileSection: unknown = parsed.profile;
    if (
      typeof profileSection !== "object" ||
      profileSection === null ||
      !("info_cache" in profileSection)
    ) {
      return [];
    }
    const infoCache: unknown = profileSection.info_cache;
    if (typeof infoCache !== "object" || infoCache === null) {
      return [];
    }
    return Object.keys(infoCache);
  } catch {
    return [];
  }
};

const listDirectoryProfiles = (userDataDir: string): string[] => {
  try {
    return readdirSync(userDataDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name !== ARC_USER_DATA_DIR &&
          !SKIPPED_CHROMIUM_PROFILES.has(entry.name)
      )
      .map((entry) => entry.name);
  } catch {
    return [];
  }
};

const chromiumProfileNames = (userDataDir: string): string[] => {
  const fromLocalState = localStateProfiles(userDataDir).filter(
    (name) => !SKIPPED_CHROMIUM_PROFILES.has(name)
  );
  return fromLocalState.length > 0
    ? fromLocalState
    : listDirectoryProfiles(userDataDir);
};

const listChromiumSourcesInDir = (
  appSupportDir: string,
  browser: string
): BrowserSource[] => {
  const userDataDir = appSupportDir;
  if (!existsSync(userDataDir)) {
    return [];
  }
  const sources: BrowserSource[] = [];
  for (const profile of chromiumProfileNames(userDataDir)) {
    const bookmarkPath = path.join(userDataDir, profile, "Bookmarks");
    if (!existsSync(bookmarkPath)) {
      continue;
    }
    sources.push({
      bookmarkPath,
      browser,
      id: `${browser}:${profile}`,
      kind: "chromium",
      profile,
    });
  }
  return sources;
};

const listArcSourcesInDir = (appSupportRoot: string): BrowserSource[] => {
  const userDataDir = path.join(appSupportRoot, ARC_USER_DATA_DIR, "User Data");
  if (!existsSync(userDataDir)) {
    return [];
  }
  const sources: BrowserSource[] = [];
  for (const profile of chromiumProfileNames(userDataDir)) {
    const bookmarkPath = path.join(userDataDir, profile, "Bookmarks");
    if (!existsSync(bookmarkPath)) {
      continue;
    }
    sources.push({
      bookmarkPath,
      browser: "arc",
      id: `arc:${profile}`,
      kind: "chromium",
      profile,
    });
  }
  return sources;
};

const absoluteIniPath = (firefoxDir: string, rawPath: string): string => {
  const decoded = (() => {
    try {
      return decodeURIComponent(rawPath);
    } catch {
      return rawPath;
    }
  })();
  return decoded.startsWith("/") ? decoded : path.join(firefoxDir, decoded);
};

/**
 * Parses a Firefox profiles.ini into absolute profile directories.
 * Sections look like `[Profile0] / Path=Profiles/xxx.default / IsRelative=1`.
 */
const profilesFromIni = (ini: string, firefoxDir: string): string[] => {
  const profiles: string[] = [];
  for (const line of ini.split("\n")) {
    const trimmed = line.trim();
    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, separatorIndex);
    if (key !== "Path") {
      continue;
    }
    const value = trimmed.slice(separatorIndex + 1);
    if (value === "") {
      continue;
    }
    profiles.push(absoluteIniPath(firefoxDir, value));
  }
  return profiles;
};

const firefoxProfileDirs = (firefoxDir: string): string[] => {
  const iniPath = path.join(firefoxDir, "profiles.ini");
  if (existsSync(iniPath)) {
    try {
      const profiles = profilesFromIni(
        readFileSync(iniPath, "utf-8"),
        firefoxDir
      );
      if (profiles.length > 0) {
        return profiles;
      }
    } catch {
      // fall through to directory glob
    }
  }
  const profilesDir = path.join(firefoxDir, "Profiles");
  if (!existsSync(profilesDir)) {
    return [];
  }
  try {
    return readdirSync(profilesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(profilesDir, entry.name));
  } catch {
    return [];
  }
};

const listFirefoxSourcesInDir = (firefoxDir: string): BrowserSource[] => {
  if (!existsSync(firefoxDir)) {
    return [];
  }
  const sources: BrowserSource[] = [];
  for (const profileDir of firefoxProfileDirs(firefoxDir)) {
    const bookmarkPath = path.join(profileDir, "places.sqlite");
    if (!existsSync(bookmarkPath)) {
      continue;
    }
    const profile = path.basename(profileDir);
    sources.push({
      bookmarkPath,
      browser: "firefox",
      id: `firefox:${profile}`,
      kind: "firefox",
      profile,
    });
  }
  return sources;
};

const listSafariSource = (homeDir: string): BrowserSource[] => {
  const bookmarkPath = path.join(
    homeDir,
    "Library",
    "Safari",
    "Bookmarks.plist"
  );
  if (!existsSync(bookmarkPath)) {
    return [];
  }
  return [
    {
      bookmarkPath,
      browser: "safari",
      id: "safari:default",
      kind: "safari",
      profile: "default",
    },
  ];
};

const bySourceId = (a: BrowserSource, b: BrowserSource): number => {
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
};

/**
 * Discovers macOS browser bookmark stores: chromium-family JSON files,
 * Firefox places.sqlite profiles, and the Safari bookmarks plist.
 * Directories that are missing or unreadable are skipped silently.
 */
export const listBrowserSources = (
  homeDir: string = homedir()
): BrowserSource[] => {
  const appSupport = path.join(homeDir, "Library", "Application Support");
  const sources: BrowserSource[] = [];

  for (const { appDir, browser } of CHROMIUM_APPS) {
    sources.push(
      ...listChromiumSourcesInDir(path.join(appSupport, appDir), browser)
    );
  }
  // Arc nests its user-data dir one level deeper than the other chromium forks.
  sources.push(
    ...listArcSourcesInDir(appSupport),
    ...listFirefoxSourcesInDir(path.join(appSupport, "Firefox")),
    ...listSafariSource(homeDir)
  );

  const seen = new Set<string>();
  return sources
    .filter((source) => {
      if (seen.has(source.id)) {
        return false;
      }
      seen.add(source.id);
      return true;
    })
    .toSorted(bySourceId);
};
