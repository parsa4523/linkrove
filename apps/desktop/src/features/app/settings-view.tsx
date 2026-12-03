// The settings main view: back header and Sources/Sync/Appearance/Confirmations panels.
import { ChevronLeft } from "lucide-react";
import { useState } from "react";

import type { ExtensionStatus } from "../../lib/bridge";
import {
  readSkipArchiveConfirm,
  writeSkipArchiveConfirm,
} from "../../lib/ui-prefs";
import { AppearancePanel } from "../settings/appearance-panel";
import { BackupPanel } from "../settings/backup-panel";
import { SourcesPanel } from "../settings/sources-panel";
import { SyncPanel } from "../settings/sync-panel";

interface SettingsViewProps {
  readonly extensionStatus: ExtensionStatus;
  readonly onBack: () => void;
}

export const SettingsView = ({
  extensionStatus,
  onBack,
}: SettingsViewProps) => {
  const [askOnArchive, setAskOnArchive] = useState(
    () => !readSkipArchiveConfirm()
  );

  return (
    <>
      <div className="border-line app-drag flex h-[52px] shrink-0 items-center gap-2 border-b px-4.5">
        <button
          aria-label="Back to bookmarks"
          className="text-ink-soft hover:bg-ink/5 hover:text-ink app-no-drag rounded-md p-1.5"
          onClick={onBack}
          type="button"
        >
          <ChevronLeft className="size-4" />
        </button>
        <h1 className="font-display text-ink text-[17px] leading-none font-bold tracking-[-0.02em]">
          Settings
        </h1>
      </div>
      <div className="app-no-drag flex flex-col gap-8 overflow-auto p-6">
        <SourcesPanel extensionStatus={extensionStatus} />
        <SyncPanel />
        <BackupPanel />
        <AppearancePanel />
        <section className="flex flex-col gap-2">
          <h2 className="text-ink text-[15px] font-semibold">Confirmations</h2>
          <label className="text-ink-2 flex w-fit cursor-pointer items-center gap-2 text-xs select-none">
            <input
              checked={askOnArchive}
              className="accent-[var(--color-accent)]"
              onChange={(event) => {
                const nextAsk = event.target.checked;
                setAskOnArchive(nextAsk);
                writeSkipArchiveConfirm(!nextAsk);
              }}
              type="checkbox"
            />
            <span>Ask before archiving single bookmarks</span>
          </label>
          <p className="text-ink-faint text-[11px]">
            Bulk archive and permanent deletion always ask for confirmation.
          </p>
        </section>
      </div>
    </>
  );
};
