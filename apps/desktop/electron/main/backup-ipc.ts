// Backup file IPC: the Save and Open dialogs. The renderer owns the backup's
// content (it holds the library); this side only picks paths and moves bytes.
import { readFile, stat, writeFile } from "node:fs/promises";

import { Option, Schema } from "effect";
import { dialog } from "electron";

import { handleAuthorized } from "./ipc-auth";
import type { GetMainWindow } from "./ipc-auth";
import { IPC_CHANNELS } from "./ipc-channels";

export const BACKUP_MAX_BYTES = 50 * 1024 * 1024;

/** `saveBackup`: the path written, or `cancelled` when the dialog closes. */
export type SaveBackupResult =
  | { readonly ok: true; readonly savedPath: string }
  | { readonly error: "cancelled" | "write-failed"; readonly ok: false };

/** `openBackup`: the file's text, or `cancelled` when the dialog closes. */
export type OpenBackupResult =
  | { readonly ok: true; readonly text: string }
  | { readonly error: "cancelled" | "read-failed"; readonly ok: false };

interface BackupIpcDeps {
  readonly getMainWindow: GetMainWindow;
}

const CANCELLED = { error: "cancelled", ok: false } as const;
const WRITE_FAILED = { error: "write-failed", ok: false } as const;
const READ_FAILED = { error: "read-failed", ok: false } as const;

const decodeString = Schema.decodeUnknownOption(Schema.String);

const defaultFileName = (now: Date): string =>
  `linkrove-backup-${now.toISOString().slice(0, 10)}.json`;

export const registerBackupIpc = (deps: BackupIpcDeps): void => {
  const { getMainWindow } = deps;

  handleAuthorized(
    IPC_CHANNELS.saveBackup,
    getMainWindow,
    async (_event, payload): Promise<SaveBackupResult> => {
      const text = Option.getOrNull(decodeString(payload));
      if (
        text === null ||
        Buffer.byteLength(text, "utf-8") > BACKUP_MAX_BYTES
      ) {
        return WRITE_FAILED;
      }
      const owner = getMainWindow();
      const options = {
        defaultPath: defaultFileName(new Date()),
        filters: [{ extensions: ["json"], name: "Linkrove backup" }],
      };
      const picked =
        owner === null
          ? await dialog.showSaveDialog(options)
          : await dialog.showSaveDialog(owner, options);
      if (picked.canceled || picked.filePath === "") {
        return CANCELLED;
      }
      try {
        await writeFile(picked.filePath, text, "utf-8");
      } catch {
        return WRITE_FAILED;
      }
      return { ok: true, savedPath: picked.filePath };
    }
  );

  handleAuthorized(
    IPC_CHANNELS.openBackup,
    getMainWindow,
    async (): Promise<OpenBackupResult> => {
      const owner = getMainWindow();
      const options = {
        filters: [{ extensions: ["json"], name: "Linkrove backup" }],
        properties: ["openFile" as const],
      };
      const picked =
        owner === null
          ? await dialog.showOpenDialog(options)
          : await dialog.showOpenDialog(owner, options);
      const [filePath] = picked.filePaths;
      if (picked.canceled || filePath === undefined) {
        return CANCELLED;
      }
      try {
        const info = await stat(filePath);
        if (info.size > BACKUP_MAX_BYTES) {
          return READ_FAILED;
        }
        const bytes = await readFile(filePath);
        if (bytes.byteLength > BACKUP_MAX_BYTES) {
          return READ_FAILED;
        }
        return { ok: true, text: bytes.toString("utf-8") };
      } catch {
        return READ_FAILED;
      }
    }
  );
};
