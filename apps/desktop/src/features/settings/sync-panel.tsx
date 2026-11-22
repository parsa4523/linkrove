// Sync panel: Evolu owner sync status via useOwnerSyncStatus, the recovery
// phrase (the app owner's mnemonic), and restore-from-phrase via app.add.
import { Mnemonic, mnemonicToOwnerSecret } from "@evolu/common";
import type { OwnerSyncStatus } from "@evolu/common/local-first";
import { useState } from "react";

import { useEvolu, useEvoluApp, useOwnerSyncStatus } from "../../evolu/store";
import { Button } from "../../ui/button";

interface StatusLine {
  readonly label: string;
  readonly tone: "ok" | "warn" | "bad";
}

const dotClassOf = (tone: StatusLine["tone"]): string => {
  if (tone === "ok") {
    return "bg-[var(--color-fresh)]";
  }
  return tone === "bad" ? "bg-[var(--color-danger)]" : "bg-[var(--color-warn)]";
};

const statusLineOf = (status: OwnerSyncStatus): StatusLine => {
  switch (status.type) {
    case "Synced": {
      return { label: "Synced", tone: "ok" };
    }
    case "Syncing":
    case "NoRelays": {
      return { label: "Syncing", tone: "warn" };
    }
    case "Disconnected": {
      return {
        label: "Reconnecting — changes wait on this device",
        tone: "warn",
      };
    }
    case "Error": {
      return {
        label: `Sync error: ${status.error.type}`,
        tone: "bad",
      };
    }
    default: {
      return { label: "Syncing", tone: "warn" };
    }
  }
};

export const SyncPanel = () => {
  const evolu = useEvolu();
  const app = useEvoluApp();
  const status = useOwnerSyncStatus();
  const line = statusLineOf(status);
  const [phrase, setPhrase] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreState, setRestoreState] = useState<
    "idle" | "restoring" | "done"
  >("idle");

  const restore = async (): Promise<void> => {
    setRestoreError(null);
    const parsed = Mnemonic.fromUnknown(draft.trim());
    if (!parsed.ok) {
      setRestoreError("That is not a valid recovery phrase.");
      return;
    }
    setRestoreState("restoring");
    const secret = mnemonicToOwnerSecret(parsed.value);
    const added = await app.add(secret);
    if (added.ok) {
      setRestoreState("done");
      setDraft("");
    } else {
      setRestoreState("idle");
      setRestoreError("Restore failed. Check the phrase and try again.");
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-ink text-[15px] font-semibold">Sync</h2>
        <p className="text-ink-soft flex items-center gap-2 text-xs">
          <span
            className={`inline-block size-2 rounded-full ${dotClassOf(line.tone)}`}
          />
          {line.label}
        </p>
      </header>
      <div className="flex flex-col gap-2">
        {phrase === null ? (
          <Button
            className="w-fit"
            onClick={() => {
              setPhrase(evolu.appOwner.mnemonic);
            }}
            shape="pill"
            size="sm"
            variant="soft"
          >
            Show recovery phrase
          </Button>
        ) : (
          <p className="bg-surface-muted rounded-xl px-3 py-2 font-mono text-xs">
            {phrase}
          </p>
        )}
        <p className="text-ink-faint text-[11px]">
          The phrase restores this library on another device or after a wipe.
          Keep it private.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-ink-soft text-xs font-medium">Restore from phrase</p>
        <textarea
          className="border-line bg-surface text-ink placeholder-ink-faint rounded-xl border px-3 py-2 text-xs outline-none"
          onChange={(event) => {
            setDraft(event.target.value);
            setRestoreError(null);
          }}
          placeholder="Paste a 12/15/18/21/24-word phrase"
          rows={2}
          value={draft}
        />
        {restoreError === null ? null : (
          <p className="text-danger text-xs" role="alert">
            {restoreError}
          </p>
        )}
        <div className="flex items-center gap-2">
          <Button
            disabled={draft.trim() === "" || restoreState === "restoring"}
            onClick={() => {
              void restore();
            }}
            shape="pill"
            size="sm"
            variant="accent"
          >
            {restoreState === "restoring" ? "Restoring…" : "Restore"}
          </Button>
          {restoreState === "done" ? (
            <span className="text-fresh text-xs">Restored.</span>
          ) : null}
        </div>
      </div>
    </section>
  );
};
