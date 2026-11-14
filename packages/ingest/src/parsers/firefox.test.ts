import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Firefox places.sqlite parser tests. The fixture db is built at test time
// with better-sqlite3 and parsed while the original is held locked.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { ParseError, parseFirefox } from "./index.ts";

const PLACES_SCHEMA = `
CREATE TABLE moz_places (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT
);
CREATE TABLE moz_bookmarks (
  id INTEGER PRIMARY KEY,
  type INTEGER NOT NULL,
  fk INTEGER,
  parent INTEGER NOT NULL,
  position INTEGER NOT NULL,
  title TEXT,
  guid TEXT NOT NULL,
  dateAdded INTEGER NOT NULL DEFAULT 0
);
`;

interface SeedRow {
  dateAdded?: number;
  fk?: number | null;
  guid: string;
  id: number;
  parent: number;
  position: number;
  title?: string | null;
  type: number;
}

const seedRows: SeedRow[] = [
  { guid: "root________", id: 1, parent: 0, position: 0, title: "", type: 2 },
  {
    guid: "toolbar_____",
    id: 2,
    parent: 1,
    position: 0,
    title: "Bookmarks Toolbar",
    type: 2,
  },
  {
    dateAdded: 1_700_000_000_000_000,
    fk: 1,
    guid: "abc11111-0000-4000-8000-000000000001",
    id: 3,
    parent: 2,
    position: 0,
    title: "Example",
    type: 1,
  },
  {
    guid: "sep11111-0000-4000-8000-000000000001",
    id: 4,
    parent: 2,
    position: 1,
    title: null,
    type: 3,
  },
  {
    guid: "fld11111-0000-4000-8000-000000000001",
    id: 5,
    parent: 2,
    position: 2,
    title: "Mozilla",
    type: 2,
  },
  {
    dateAdded: 1_700_000_100_000_000,
    fk: 2,
    guid: "bm222222-0000-4000-8000-000000000001",
    id: 6,
    parent: 5,
    position: 0,
    title: "Firefox",
    type: 1,
  },
];

const newTempDir = (prefix: string): Promise<string> =>
  mkdtemp(path.join(tmpdir(), prefix));

const buildFixtureProfile = async (): Promise<string> => {
  const profileDir = await newTempDir("bookmark-firefox-profile-");
  const db = new Database(path.join(profileDir, "places.sqlite"));
  db.exec(PLACES_SCHEMA);
  const insertPlace = db.prepare(
    "INSERT INTO moz_places (id, url, title) VALUES (?, ?, ?)"
  );
  insertPlace.run(1, "https://example.com/", "Example");
  insertPlace.run(2, "https://www.mozilla.org/", "Mozilla");
  const insertBookmark = db.prepare(
    `INSERT INTO moz_bookmarks (id, type, fk, parent, position, title, guid, dateAdded)
     VALUES (@id, @type, @fk, @parent, @position, @title, @guid, @dateAdded)`
  );
  for (const row of seedRows) {
    insertBookmark.run({
      dateAdded: row.dateAdded ?? 0,
      fk: row.fk ?? null,
      guid: row.guid,
      id: row.id,
      parent: row.parent,
      position: row.position,
      title: row.title ?? null,
      type: row.type,
    });
  }
  db.close();
  return profileDir;
};

describe("parseFirefox", () => {
  it("parses moz_bookmarks joined with moz_places into guids and parents", async () => {
    const profileDir = await buildFixtureProfile();
    try {
      const nodes = await parseFirefox(profileDir);

      // Root row excluded; toolbar collection + bookmark + separator + nested
      // collection + nested bookmark.
      expect(nodes.length).toBe(5);

      const toolbar = nodes.at(0);
      expect(toolbar).toMatchObject({
        externalId: "toolbar_____",
        index: 0,
        kind: "collection",
        parentExternalId: null,
        title: "Bookmarks Toolbar",
        url: null,
      });

      const example = nodes.at(1);
      expect(example).toMatchObject({
        externalId: "abc11111-0000-4000-8000-000000000001",
        index: 0,
        kind: "bookmark",
        parentExternalId: "toolbar_____",
        title: "Example",
        url: "https://example.com/",
      });
      // PRTime micros -> unix ms.
      expect(example?.dateAdded).toBe(1_700_000_000_000);

      expect(nodes[2]).toMatchObject({
        externalId: "sep11111-0000-4000-8000-000000000001",
        index: 1,
        kind: "separator",
        parentExternalId: "toolbar_____",
        url: null,
      });

      expect(nodes[3]).toMatchObject({
        externalId: "fld11111-0000-4000-8000-000000000001",
        index: 2,
        kind: "collection",
        parentExternalId: "toolbar_____",
        title: "Mozilla",
      });

      expect(nodes[4]).toMatchObject({
        externalId: "bm222222-0000-4000-8000-000000000001",
        index: 0,
        kind: "bookmark",
        parentExternalId: "fld11111-0000-4000-8000-000000000001",
        title: "Firefox",
        url: "https://www.mozilla.org/",
      });
      expect(nodes.at(4)?.dateAdded).toBe(1_700_000_100_000);
    } finally {
      await rm(profileDir, { force: true, recursive: true });
    }
  });

  it("reads a profile whose live db is exclusively locked", async () => {
    const profileDir = await buildFixtureProfile();
    const lockHolder = new Database(path.join(profileDir, "places.sqlite"));
    try {
      lockHolder.exec("BEGIN EXCLUSIVE");
      const nodes = await parseFirefox(profileDir);
      expect(nodes.length).toBe(5);
    } finally {
      lockHolder.close();
      await rm(profileDir, { force: true, recursive: true });
    }
  });

  it("rejects a profile dir without places.sqlite with a tagged error", async () => {
    const emptyDir = await newTempDir("bookmark-firefox-empty-");
    await writeFile(path.join(emptyDir, "unrelated.txt"), "nothing");
    try {
      const result = parseFirefox(emptyDir);
      await expect(result).rejects.toBeInstanceOf(ParseError);
      await expect(result).rejects.toMatchObject({ _tag: "ParseError" });
    } finally {
      await rm(emptyDir, { force: true, recursive: true });
    }
  });

  it("copes with a db missing the root bookmark row", async () => {
    const profileDir = await newTempDir("bookmark-firefox-noroot-");
    try {
      const db = new Database(path.join(profileDir, "places.sqlite"));
      db.exec(PLACES_SCHEMA);
      db.prepare(
        "INSERT INTO moz_places (id, url, title) VALUES (?, ?, ?)"
      ).run(1, "https://example.com/", "Example");
      db.prepare(
        `INSERT INTO moz_bookmarks (id, type, fk, parent, position, title, guid)
         VALUES (10, 1, 1, 99, 0, 'Orphan', 'orphan111-0000-4000-8000-000000000001')`
      ).run();
      db.close();

      const nodes = await parseFirefox(profileDir);
      expect(nodes.length).toBe(1);
      expect(nodes[0]).toMatchObject({
        externalId: "orphan111-0000-4000-8000-000000000001",
        parentExternalId: null,
      });
    } finally {
      await rm(profileDir, { force: true, recursive: true });
    }
  });
});
