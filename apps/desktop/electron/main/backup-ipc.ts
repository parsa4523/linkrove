// Backup file IPC: the Save and Open dialogs. The renderer owns the backup's
// content (it holds the library); this side only picks paths and moves bytes.
import { readFile, writeFile } from "node:fs/promises";

import { dialog, BrowserWindow, ipcMain } from "electron";

import { IPC_CHANNELS } from "./ipc-channels";

/** `saveBackup`: the path written, or `cancelled` when the dialog closes. */
export type SaveBackupResult =
  | { readonly ok: true; readonly savedPath: string }
  | { readonly error: "cancelled" | "write-failed"; readonly ok: false };

/** `openBackup`: the file's text, or `cancelled` when the dialog closes. */
export type OpenBackupResult =
  | { readonly ok: true; readonly text: string }
  | { readonly error: "cancelled" | "read-failed"; readonly ok: false };

const CANCELLED = { error: "cancelled", ok: false } as const;

/** The window a dialog belongs to; dialogs are modal to it when found. */
const ownerWindow = (): BrowserWindow | null =>
  BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;

const defaultFileName = (now: Date): string =>
  `bookmark-backup-${now.toISOString().slice(0, 10)}.json`;

export const registerBackupIpc = (): void => {
  ipcMain.handle(
    IPC_CHANNELS.saveBackup,
    async (_event, payload: unknown): Promise<SaveBackupResult> => {
      if (typeof payload !== "string") {
        return { error: "cancelled", ok: false };
      }
      const owner = ownerWindow();
      const options = {
        defaultPath: defaultFileName(new Date()),
        filters: [{ extensions: ["json"], name: "Bookmark backup" }],
      };
      const picked =
        owner === null
          ? await dialog.showSaveDialog(options)
          : await dialog.showSaveDialog(owner, options);
      if (picked.canceled || picked.filePath === "") {
        return CANCELLED;
      }
      try {
        await writeFile(picked.filePath, payload, "utf-8");
      } catch {
        return { error: "write-failed", ok: false };
      }
      return { ok: true, savedPath: picked.filePath };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.openBackup,
    async (): Promise<OpenBackupResult> => {
      const owner = ownerWindow();
      const options = {
        filters: [{ extensions: ["json"], name: "Bookmark backup" }],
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
        return { ok: true, text: await readFile(filePath, "utf-8") };
      } catch {
        return { error: "read-failed", ok: false };
      }
    }
  );
};
