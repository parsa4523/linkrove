import { useCallback, useEffect, useState } from "react";
import { browser } from "wxt/browser";

import { STORAGE_KEYS } from "../../src/lib/constants.ts";
import type { LogEntry } from "../../src/lib/logger.ts";
import { isExtensionStatus } from "../../src/lib/popup-protocol.ts";
import type {
  ExtensionStatus,
  PopupMessage,
  PopupReply,
} from "../../src/lib/popup-protocol.ts";

interface StorageChangeLike {
  newValue?: unknown;
}

const statusLabel = (status: ExtensionStatus): string => {
  if (status.paused) {
    return "Paused";
  }
  if (status.syncing) {
    return "Importing…";
  }
  if (status.socket === "open") {
    return "Connected";
  }
  if (status.socket === "connecting") {
    return "Connecting";
  }
  return "Waiting for Bookmark app";
};

const requestState = async (): Promise<PopupReply | null> => {
  const message: PopupMessage = { kind: "bmkGetState" };
  try {
    return await browser.runtime.sendMessage<PopupMessage, PopupReply>(message);
  } catch {
    return null;
  }
};

const loadStoredStatus = async (): Promise<ExtensionStatus | null> => {
  try {
    const bag = await browser.storage.local.get(STORAGE_KEYS.status);
    const raw: unknown = bag[STORAGE_KEYS.status];
    return isExtensionStatus(raw) ? raw : null;
  } catch {
    return null;
  }
};

const PopupApp = () => {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    const reply = (await requestState()) ?? {
      error: "background unavailable",
      logs: [],
      ok: false,
      status: null,
    };
    setLogs(reply.logs);
    setError(reply.error);
    if (reply.status !== null) {
      setStatus(reply.status);
      return;
    }
    setStatus(await loadStoredStatus());
  }, []);

  useEffect(() => {
    void refresh();
    const listener = (
      changes: Record<string, StorageChangeLike>,
      areaName: string
    ): void => {
      if (areaName !== "local") {
        return;
      }
      if (changes[STORAGE_KEYS.status] === undefined) {
        return;
      }
      void refresh();
    };
    browser.storage.onChanged.addListener(listener);
    return () => {
      browser.storage.onChanged.removeListener(listener);
    };
  }, [refresh]);

  const syncNow = async (): Promise<void> => {
    const message: PopupMessage = { kind: "bmkSyncNow" };
    try {
      const reply = await browser.runtime.sendMessage<PopupMessage, PopupReply>(
        message
      );
      setError(reply.error);
      setLogs(reply.logs);
      await refresh();
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : "sync failed");
    }
  };

  if (status === null) {
    return (
      <main className="popup-root">
        <p className="muted">Connecting to the extension…</p>
      </main>
    );
  }

  return (
    <main className="popup-root">
      <h1>Bookmark</h1>
      <section className="status-row" aria-live="polite">
        <span aria-hidden="true" className={`dot dot-${status.socket}`} />
        <span className="status-label">{statusLabel(status)}</span>
        <span className="muted">{status.browser ?? "unknown browser"}</span>
      </section>

      {status.paused && (
        <p className="warning" role="alert">
          Importing is paused in the Bookmark desktop app.
        </p>
      )}

      <dl className="stats">
        <dt>Desktop</dt>
        <dd>{status.deviceName ?? "—"}</dd>
        <dt>Last sync</dt>
        <dd>
          {status.lastSyncedAt === null
            ? "—"
            : new Date(status.lastSyncedAt).toLocaleTimeString()}
        </dd>
      </dl>

      {status.lastError !== null && (
        <p className="error" role="alert">
          {status.lastError}
        </p>
      )}
      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <button
        disabled={!status.connected || status.syncing}
        onClick={() => {
          void syncNow();
        }}
        type="button"
      >
        {status.syncing ? "Syncing…" : "Sync now"}
      </button>

      <h2>Diagnostics</h2>
      <ul className="log">
        {logs.toReversed().map((entry, index) => (
          <li
            key={`${String(index)}-${entry.at}`}
            className={`log-${entry.level}`}
          >
            <span className="mono">{entry.at.slice(11, 19)}</span>{" "}
            {entry.message}
          </li>
        ))}
        {logs.length === 0 && <li className="muted">No recent activity.</li>}
      </ul>
    </main>
  );
};

export default PopupApp;
