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
  if (!status.paired) {
    return "Unpaired";
  }
  if (status.socket === "connecting") {
    return "Connecting";
  }
  if (status.socket === "open") {
    return "Paired";
  }
  return "Reconnecting";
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
  const [pairError, setPairError] = useState<string | null>(null);
  const [token, setToken] = useState("");

  const refresh = useCallback(async (): Promise<void> => {
    const reply = (await requestState()) ?? {
      error: "background unavailable",
      logs: [],
      ok: false,
      status: null,
    };
    setLogs(reply.logs);
    setPairError(reply.error);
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

  const submitToken = async (): Promise<void> => {
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      return;
    }
    const message: PopupMessage = { kind: "bmkPair", token: trimmed };
    try {
      const reply = await browser.runtime.sendMessage<PopupMessage, PopupReply>(
        message
      );
      setPairError(reply.error);
      setLogs(reply.logs);
      setToken("");
      await refresh();
    } catch (error) {
      setPairError(error instanceof Error ? error.message : "pairing failed");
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

      {status.degraded && (
        <p className="warning" role="alert">
          Queue overflowed — {String(status.droppedBatches)} oldest batch(es)
          were dropped.
        </p>
      )}
      {!status.paired && (
        <p className="warning" role="alert">
          Not paired with the desktop app.
        </p>
      )}

      <dl className="stats">
        <dt>Queue</dt>
        <dd>
          {String(status.queueBatches)} batches / {String(status.queueOps)} ops
        </dd>
        <dt>In flight</dt>
        <dd>{String(status.inflightBatches)}</dd>
        <dt>Last acked</dt>
        <dd className="mono">{status.lastAckedBatchId ?? "—"}</dd>
        <dt>Device</dt>
        <dd>{status.deviceName ?? "—"}</dd>
      </dl>

      {status.lastError !== null && (
        <p className="error" role="alert">
          {status.lastError}
        </p>
      )}

      <form
        className="pair-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submitToken();
        }}
      >
        <label htmlFor="pairing-token">Pairing token</label>
        <input
          id="pairing-token"
          onChange={(event) => {
            setToken(event.target.value);
          }}
          placeholder="Paste token from the desktop app"
          type="password"
          value={token}
        />
        <button disabled={token.trim().length === 0} type="submit">
          Pair
        </button>
      </form>
      {pairError !== null && (
        <p className="error" role="alert">
          {pairError}
        </p>
      )}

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
