// Backup panel: export the library to a file and import one back in.
import { Download, Upload } from "lucide-react";
import { useState } from "react";

import { useEvolu } from "../../evolu/store";
import { Button } from "../../ui/button";
import type { ImportBackupResult } from "./backup-actions";
import { exportBackup, importBackup } from "./backup-actions";

const plural = (count: number, noun: string): string =>
  `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

const countTimes = (count: number, noun: string): string =>
  `${String(count)} ${noun}${count === 1 ? " was" : "s were"}`;

const exportMessage = (
  result: Awaited<ReturnType<typeof exportBackup>>
): string | null => {
  if (!result.ok) {
    return result.error === "write-failed"
      ? "The file could not be written. Try another location."
      : null;
  }
  return `Saved ${plural(result.counts.bookmarks, "bookmark")} and ${plural(result.counts.collections, "collection")}.`;
};

const IMPORT_ERRORS: Record<
  Exclude<ImportBackupResult, { ok: true }>["error"],
  string | null
> = {
  cancelled: null,
  invalid: "That file is not a readable backup.",
  "not-a-backup": "That file is not a Bookmark backup.",
  "read-failed": "The file could not be read.",
  "too-large": "That file is too large to be a backup.",
};

const importMessage = (result: ImportBackupResult): string | null => {
  if (!result.ok) {
    return IMPORT_ERRORS[result.error];
  }
  if (result.added.bookmarks === 0 && result.added.collections === 0) {
    return "Everything in that backup is already in your library.";
  }
  const added = `Added ${plural(result.added.bookmarks, "bookmark")} and ${plural(result.added.collections, "collection")}.`;
  const dropped =
    result.dropped > 0
      ? ` ${countTimes(result.dropped, "item")} skipped because they could not be read.`
      : "";
  return `${added}${dropped}`;
};

export const BackupPanel = () => {
  const evolu = useEvolu();
  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly text: string;
    readonly tone: "error" | "ok";
  } | null>(null);

  const report = (message: string | null, ok: boolean): void => {
    setBusy(null);
    if (message !== null) {
      setFeedback({ text: message, tone: ok ? "ok" : "error" });
    }
  };

  const onExport = async (): Promise<void> => {
    setBusy("export");
    setFeedback(null);
    try {
      const result = await exportBackup(evolu);
      report(exportMessage(result), result.ok);
    } catch {
      report("The backup could not be exported. Try again.", false);
    } finally {
      setBusy(null);
    }
  };

  const onImport = async (): Promise<void> => {
    setBusy("import");
    setFeedback(null);
    try {
      const result = await importBackup(evolu);
      report(importMessage(result), result.ok);
    } catch {
      report("The backup could not be imported. Try again.", false);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-ink text-md font-semibold">Backup</h2>
      <p className="text-ink-soft text-xs">
        Save your library to a readable file, or merge a backup into this one.
        Importing adds what is missing and never overwrites what is already
        here.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy !== null}
          icon={<Download className="size-3.5" />}
          onClick={() => {
            void onExport();
          }}
          shape="pill"
          size="sm"
          variant="soft"
        >
          {busy === "export" ? "Saving…" : "Export library"}
        </Button>
        <Button
          disabled={busy !== null}
          icon={<Upload className="size-3.5" />}
          onClick={() => {
            void onImport();
          }}
          shape="pill"
          size="sm"
          variant="soft"
        >
          {busy === "import" ? "Importing…" : "Import backup"}
        </Button>
      </div>
      {feedback === null ? null : (
        <p
          className={
            feedback.tone === "error"
              ? "text-danger text-xs"
              : "text-ink-soft text-xs"
          }
          role="status"
        >
          {feedback.text}
        </p>
      )}
      <p className="text-ink-faint text-xs">
        The file is plain text and not encrypted. It holds your bookmarks,
        collections and tags; images are fetched again after an import.
      </p>
    </section>
  );
};
