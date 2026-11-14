// Browser bookmark parsers: chromium Bookmarks JSON, Firefox places.sqlite,
// Safari Bookmarks.plist. All read-only; the only writes are the Firefox db
// snapshot into a temp dir (the live db is locked while Firefox runs).
import { execFile } from "node:child_process";
import type { Hash } from "node:crypto";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import Database from "better-sqlite3";

import type { ParsedNode } from "../types.ts";

export type { ParsedNode } from "../types.ts";

const execFileAsync = promisify(execFile);

export type ParseErrorReason =
  | "accessDenied"
  | "invalidFormat"
  | "notFound"
  | "toolUnavailable";

/** Tagged parse failure: callers can `catch` and switch on `reason`. */
export class ParseError extends Error {
  readonly browser: string;
  readonly reason: ParseErrorReason;
  readonly _tag = "ParseError" as const;

  constructor(args: {
    browser: string;
    cause?: unknown;
    message: string;
    reason: ParseErrorReason;
  }) {
    super(args.message, { cause: args.cause });
    this.browser = args.browser;
    this.name = "ParseError";
    this.reason = args.reason;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const optionalString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const optionalNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const CHROME_EPOCH_OFFSET_MS = 11_644_473_600_000;

/** Chromium serializes `date_added` (micros since 1601-01-01) as a string. */
const chromeEpochToUnixMs = (value: unknown): number | null => {
  const micros =
    typeof value === "string"
      ? optionalNumber(Number(value))
      : optionalNumber(value);
  if (micros === null || micros <= 0) {
    return null;
  }
  return Math.round(micros / 1000 - CHROME_EPOCH_OFFSET_MS);
};

const SAFARI_EPOCH_OFFSET_S = 978_307_200;

/** Safari `WebBookmarkDateAdded` is seconds since 2001-01-01 UTC. */
const safariEpochToUnixMs = (value: unknown): number | null => {
  const seconds = optionalNumber(value);
  if (seconds === null || seconds <= 0) {
    return null;
  }
  return Math.round((seconds + SAFARI_EPOCH_OFFSET_S) * 1000);
};

// --- Chromium ---

export interface ChromiumParseResult {
  /** true/false when the file carried a checksum; null when absent. */
  checksumMatch: boolean | null;
  nodes: ParsedNode[];
}

const hashChunk = (
  hash: Hash,
  text: string,
  encoding: "utf-8" | "utf16le"
): void => {
  hash.update(Buffer.from(text, encoding));
};

/**
 * Advisory MD5 checksum per `bookmark_codec.cc`: over each root folder,
 * `id` + UTF-16 title + "folder" (folders, before children) or `id` +
 * UTF-16 title + "url" + UTF-8 url (leaves). A mismatch means the on-disk
 * file was hand-edited; parsing still proceeds.
 */
const computeChromiumChecksum = (roots: Record<string, unknown>[]): string => {
  const hash = createHash("md5");
  const walkFolder = (raw: Record<string, unknown>): void => {
    hashChunk(hash, optionalString(raw.id) ?? "", "utf-8");
    hashChunk(hash, optionalString(raw.name) ?? "", "utf16le");
    hashChunk(hash, "folder", "utf-8");
    const { children } = raw;
    if (!Array.isArray(children)) {
      return;
    }
    for (const child of children) {
      if (!isRecord(child)) {
        continue;
      }
      if (child.type === "url") {
        hashChunk(hash, optionalString(child.id) ?? "", "utf-8");
        hashChunk(hash, optionalString(child.name) ?? "", "utf16le");
        hashChunk(hash, "url", "utf-8");
        hashChunk(hash, optionalString(child.url) ?? "", "utf-8");
      } else {
        walkFolder(child);
      }
    }
  };
  for (const root of roots) {
    walkFolder(root);
  }
  return hash.digest("hex");
};

const walkChromiumNode = (
  raw: Record<string, unknown>,
  parentExternalId: string | null,
  index: number,
  out: ParsedNode[]
): void => {
  const externalId = optionalString(raw.guid) ?? optionalString(raw.id);
  if (externalId === null) {
    return;
  }
  if (raw.type === "separator") {
    out.push({
      externalId,
      index,
      kind: "separator",
      parentExternalId,
      title: "",
      url: null,
    });
    return;
  }
  if (raw.type === "url") {
    const node: ParsedNode = {
      externalId,
      index,
      kind: "bookmark",
      parentExternalId,
      title: optionalString(raw.name) ?? "",
      url: optionalString(raw.url),
    };
    const dateAdded = chromeEpochToUnixMs(raw.date_added);
    if (dateAdded !== null) {
      node.dateAdded = dateAdded;
    }
    out.push(node);
    return;
  }
  if (raw.type !== "folder") {
    return;
  }
  out.push({
    externalId,
    index,
    kind: "collection",
    parentExternalId,
    title: optionalString(raw.name) ?? "",
    url: null,
  });
  const { children } = raw;
  if (!Array.isArray(children)) {
    return;
  }
  for (const [childIndex, child] of children.entries()) {
    if (isRecord(child)) {
      walkChromiumNode(child, externalId, childIndex, out);
    }
  }
};

const CHROMIUM_ROOT_KEYS: readonly string[] = [
  "bookmark_bar",
  "other",
  "synced",
];

/** Parses chromium `Bookmarks`; also returns the advisory checksum verdict. */
export const parseChromiumWithChecksum = async (
  filePath: string
): Promise<ChromiumParseResult> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(filePath, "utf-8"));
  } catch (error) {
    throw new ParseError({
      browser: "chromium",
      cause: error,
      message: `unreadable chromium bookmarks file: ${filePath}`,
      reason: "invalidFormat",
    });
  }
  if (!isRecord(parsed) || !isRecord(parsed.roots)) {
    throw new ParseError({
      browser: "chromium",
      message: `chromium bookmarks file has no roots object: ${filePath}`,
      reason: "invalidFormat",
    });
  }
  const nodes: ParsedNode[] = [];
  const rootRecords: Record<string, unknown>[] = [];
  for (const key of CHROMIUM_ROOT_KEYS) {
    const root = parsed.roots[key];
    if (!isRecord(root)) {
      continue;
    }
    rootRecords.push(root);
    walkChromiumNode(root, null, 0, nodes);
  }
  const expected = optionalString(parsed.checksum);
  return {
    checksumMatch:
      expected === null
        ? null
        : computeChromiumChecksum(rootRecords) === expected,
    nodes,
  };
};

/** Parses a chromium `Bookmarks` JSON file into a flat ParsedNode list. */
export const parseChromium = async (
  filePath: string
): Promise<ParsedNode[]> => {
  const result = await parseChromiumWithChecksum(filePath);
  return result.nodes;
};

// --- Firefox ---

interface FirefoxRow {
  dateAdded: number | null;
  guid: string;
  id: number;
  parentId: number;
  position: number;
  title: string | null;
  type: number;
  url: string | null;
}

const FIREFOX_BOOKMARK_TYPE = 1;
const FIREFOX_FOLDER_TYPE = 2;
const FIREFOX_SEPARATOR_TYPE = 3;
const FIREFOX_ROOT_PARENT_ID = 0;
const FIREFOX_DB_FILES: readonly string[] = [
  "places.sqlite",
  "places.sqlite-wal",
  "places.sqlite-shm",
];

const pushFirefoxNode = (
  row: FirefoxRow,
  parentExternalId: string | null,
  out: ParsedNode[]
): void => {
  const index = row.position;
  if (row.type === FIREFOX_SEPARATOR_TYPE) {
    out.push({
      externalId: row.guid,
      index,
      kind: "separator",
      parentExternalId,
      title: "",
      url: null,
    });
    return;
  }
  if (row.type === FIREFOX_BOOKMARK_TYPE) {
    const node: ParsedNode = {
      externalId: row.guid,
      index,
      kind: "bookmark",
      parentExternalId,
      title: row.title ?? "",
      url: row.url,
    };
    if (row.dateAdded !== null) {
      node.dateAdded = Math.round(row.dateAdded / 1000);
    }
    out.push(node);
    return;
  }
  if (row.type === FIREFOX_FOLDER_TYPE) {
    out.push({
      externalId: row.guid,
      index,
      kind: "collection",
      parentExternalId,
      title: row.title ?? "",
      url: null,
    });
  }
};

/**
 * Parses a Firefox profile's places.sqlite. The live database is locked while
 * Firefox runs, so places.sqlite (+ -wal/-shm) is copied to a temp dir and
 * opened read-only from there.
 */
export const parseFirefox = async (
  profileDir: string
): Promise<ParsedNode[]> => {
  const tempDir = await mkdtemp(
    path.join(tmpdir(), "bookmark-ingest-firefox-")
  );
  let db: Database.Database | undefined;
  try {
    await Promise.all(
      FIREFOX_DB_FILES.filter((fileName) =>
        existsSync(path.join(profileDir, fileName))
      ).map((fileName) =>
        copyFile(path.join(profileDir, fileName), path.join(tempDir, fileName))
      )
    );
    const dbPath = path.join(tempDir, "places.sqlite");
    db = new Database(dbPath, { fileMustExist: true, readonly: true });
    const rows = db
      .prepare<unknown[], FirefoxRow>(
        `SELECT b.dateAdded AS dateAdded,
                b.guid AS guid,
                b.id AS id,
                b.parent AS parentId,
                b.position AS position,
                b.title AS title,
                b.type AS type,
                p.url AS url
         FROM moz_bookmarks b
         LEFT JOIN moz_places p ON p.id = b.fk`
      )
      .all();
    const guidById = new Map<number, string>();
    const childrenByParent = new Map<number, FirefoxRow[]>();
    let rootRow: FirefoxRow | undefined;
    for (const row of rows) {
      guidById.set(row.id, row.guid);
      if (row.parentId === FIREFOX_ROOT_PARENT_ID) {
        rootRow = row;
        continue;
      }
      const siblings = childrenByParent.get(row.parentId);
      if (siblings === undefined) {
        childrenByParent.set(row.parentId, [row]);
      } else {
        siblings.push(row);
      }
    }
    const out: ParsedNode[] = [];
    const emitChildren = (
      parentId: number,
      parentExternalId: string | null
    ): void => {
      const children = childrenByParent.get(parentId) ?? [];
      const ordered = children.toSorted((a, b) => a.position - b.position);
      for (const row of ordered) {
        pushFirefoxNode(row, parentExternalId, out);
        if (row.type === FIREFOX_FOLDER_TYPE) {
          emitChildren(row.id, row.guid);
        }
      }
    };
    if (rootRow === undefined) {
      // Degenerate db without the root row: rows whose parent row is missing
      // become the top level.
      const topLevelIds = new Set<number>();
      for (const row of rows) {
        if (!guidById.has(row.parentId)) {
          topLevelIds.add(row.parentId);
        }
      }
      for (const parentId of topLevelIds) {
        emitChildren(parentId, null);
      }
    } else {
      emitChildren(rootRow.id, null);
    }
    return out;
  } catch (error) {
    throw new ParseError({
      browser: "firefox",
      cause: error,
      message: `failed to read firefox places.sqlite in ${profileDir}`,
      reason: "invalidFormat",
    });
  } finally {
    db?.close();
    await rm(tempDir, { force: true, recursive: true });
  }
};

// --- Safari ---

const SAFARI_TYPE_LIST = "WebBookmarkTypeList";
const SAFARI_TYPE_LEAF = "WebBookmarkTypeLeaf";
const SAFARI_TYPE_PROXY = "WebBookmarkTypeProxy";
const MAX_PLUTIL_STDOUT_BYTES = 16 * 1024 * 1024;

const PERMISSION_DENIED_PATTERN =
  /operation\s+not\s+permitted|access\s+denied|permission/iu;
const NOT_FOUND_PATTERN =
  /could\s+not\s+(?:open|read)|does\s+not\s+exist|no\s+such\s+file/iu;

const safariLeafTitle = (raw: Record<string, unknown>): string => {
  const uriDictionary = raw.URIDictionary;
  if (!isRecord(uriDictionary)) {
    return "";
  }
  return optionalString(uriDictionary.title) ?? "";
};

const walkSafariNode = (
  raw: Record<string, unknown>,
  parentExternalId: string | null,
  index: number,
  out: ParsedNode[]
): void => {
  const type = optionalString(raw.WebBookmarkType);
  if (type === SAFARI_TYPE_PROXY) {
    return;
  }
  const externalId = optionalString(raw.WebBookmarkGUID);
  if (externalId === null) {
    return;
  }
  if (type === SAFARI_TYPE_LEAF) {
    const node: ParsedNode = {
      externalId,
      index,
      kind: "bookmark",
      parentExternalId,
      title: safariLeafTitle(raw),
      url: optionalString(raw.URLString),
    };
    const dateAdded = safariEpochToUnixMs(raw.WebBookmarkDateAdded);
    if (dateAdded !== null) {
      node.dateAdded = dateAdded;
    }
    out.push(node);
    return;
  }
  if (type !== SAFARI_TYPE_LIST) {
    return;
  }
  out.push({
    externalId,
    index,
    kind: "collection",
    parentExternalId,
    title: optionalString(raw.Title) ?? "",
    url: null,
  });
  const children = raw.Children;
  if (!Array.isArray(children)) {
    return;
  }
  for (const [childIndex, child] of children.entries()) {
    if (isRecord(child)) {
      walkSafariNode(child, externalId, childIndex, out);
    }
  }
};

const safariError = (plistPath: string, error: unknown): ParseError => {
  if (!isRecord(error)) {
    return new ParseError({
      browser: "safari",
      cause: error,
      message: `plutil failed for ${plistPath}`,
      reason: "invalidFormat",
    });
  }
  const { code } = error;
  const stderr = typeof error.stderr === "string" ? error.stderr : "";
  const causeMessage = error instanceof Error ? error.message : "";
  const detail = `${stderr} ${causeMessage}`;
  if (code === "ENOENT") {
    return new ParseError({
      browser: "safari",
      cause: error,
      message: "plutil is not available on this system",
      reason: "toolUnavailable",
    });
  }
  if (
    code === "EPERM" ||
    code === "EACCES" ||
    PERMISSION_DENIED_PATTERN.test(detail)
  ) {
    return new ParseError({
      browser: "safari",
      cause: error,
      message: `safari bookmarks denied by macOS (TCC) for ${plistPath}`,
      reason: "accessDenied",
    });
  }
  if (NOT_FOUND_PATTERN.test(detail)) {
    return new ParseError({
      browser: "safari",
      cause: error,
      message: `safari bookmarks plist not found: ${plistPath}`,
      reason: "notFound",
    });
  }
  return new ParseError({
    browser: "safari",
    cause: error,
    message: `plutil could not convert ${plistPath}${stderr === "" ? "" : `: ${stderr.trim()}`}`,
    reason: "invalidFormat",
  });
};

/**
 * Parses a Safari Bookmarks.plist by converting it to JSON with
 * `plutil -convert json -o -`. TCC permission denials reject with a
 * ParseError tagged `reason: "accessDenied"` instead of crashing.
 */
export const parseSafari = async (plistPath: string): Promise<ParsedNode[]> => {
  let stdout: string;
  try {
    const { stdout: plutilStdout } = await execFileAsync(
      "plutil",
      ["-convert", "json", "-o", "-", plistPath],
      {
        encoding: "utf-8",
        maxBuffer: MAX_PLUTIL_STDOUT_BYTES,
      }
    );
    stdout = plutilStdout;
  } catch (error) {
    throw safariError(plistPath, error);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    throw new ParseError({
      browser: "safari",
      cause: error,
      message: `plutil produced invalid JSON for ${plistPath}`,
      reason: "invalidFormat",
    });
  }
  if (!isRecord(parsed)) {
    throw new ParseError({
      browser: "safari",
      message: `safari bookmarks plist root is not a dictionary: ${plistPath}`,
      reason: "invalidFormat",
    });
  }
  const out: ParsedNode[] = [];
  const children = parsed.Children;
  if (Array.isArray(children)) {
    for (const [childIndex, child] of children.entries()) {
      if (isRecord(child)) {
        walkSafariNode(child, null, childIndex, out);
      }
    }
  }
  return out;
};
