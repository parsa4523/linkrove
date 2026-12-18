// Backup actions: load the library's rows, build or merge a backup file, and
// move it through the Electron file dialogs. The file format and the merge
// rules live in @linkrove/schema/backup; this is the app's wiring.
import {
  buildBackup,
  parseBackup,
  planBackupMerge,
} from "@linkrove/schema/backup";
import type { LibrarySnapshot } from "@linkrove/schema/backup";
import { bookmarks, collections, tags } from "@linkrove/schema/queries";

import { applyChunkedLibraryWrites } from "../../evolu/apply";
import type { AppEvolu } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";

export interface BackupCounts {
  readonly bookmarks: number;
  readonly collections: number;
}

export type ExportBackupResult =
  | {
      readonly counts: BackupCounts;
      readonly ok: true;
      readonly savedPath: string;
    }
  | { readonly error: "cancelled" | "write-failed"; readonly ok: false };

export type ImportBackupResult =
  | {
      readonly added: BackupCounts;
      readonly dropped: number;
      readonly ok: true;
      readonly skipped: number;
    }
  | {
      readonly error:
        | "cancelled"
        | "invalid"
        | "not-a-backup"
        | "read-failed"
        | "too-large";
      readonly ok: false;
    };

/** Reads the four tables a backup describes, with the app's named queries. */
const loadSnapshot = async (evolu: AppEvolu): Promise<LibrarySnapshot> => {
  const [bookmarkRows, collectionRows, tagRows, tagJoins] = await Promise.all([
    evolu.loadQuery(bookmarks.allIncludingTrashed()),
    evolu.loadQuery(collections.allIncludingTrashed()),
    evolu.loadQuery(tags.allNames()),
    evolu.loadQuery(tags.allBookmarkTags()),
  ]);
  return {
    bookmarks: bookmarkRows.map((row) => ({
      ...row,
      isDeleted: row.isDeleted,
    })),
    collections: collectionRows.map((row) => ({
      ...row,
      deletedAt: row.deletedAt,
      isDeleted: row.isDeleted,
    })),
    tagJoins,
    tags: tagRows.map((row) => ({
      ...row,
      isDeleted: row.isDeleted,
    })),
  };
};

export const exportBackup = async (
  evolu: AppEvolu
): Promise<ExportBackupResult> => {
  const file = buildBackup(await loadSnapshot(evolu));
  const saved = await bookmarkBridge().saveBackup(
    JSON.stringify(file, null, 2)
  );
  if (!saved.ok) {
    return { error: saved.error, ok: false };
  }
  return {
    counts: {
      bookmarks: file.bookmarks.length,
      collections: file.collections.length,
    },
    ok: true,
    savedPath: saved.savedPath,
  };
};

export const importBackup = async (
  evolu: AppEvolu
): Promise<ImportBackupResult> => {
  const opened = await bookmarkBridge().openBackup();
  if (!opened.ok) {
    return { error: opened.error, ok: false };
  }
  const parsed = parseBackup(opened.text);
  if (!parsed.ok) {
    return { error: parsed.error, ok: false };
  }
  const plan = planBackupMerge(parsed.value, await loadSnapshot(evolu));
  applyChunkedLibraryWrites(evolu, plan.changes);
  const addedIn = (table: string): number =>
    plan.changes.filter((change) => change.table === table).length;
  return {
    added: {
      bookmarks: addedIn("bookmark"),
      collections: addedIn("collection"),
    },
    dropped: plan.droppedCount,
    ok: true,
    skipped: plan.skippedCount,
  };
};
