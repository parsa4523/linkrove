import { useCallback, useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";

import { STORAGE_KEYS } from "../../src/lib/constants.ts";
import type { LogEntry } from "../../src/lib/logger.ts";
import {
  isExtensionStatus,
  isPopupReply,
} from "../../src/lib/popup-protocol.ts";
import type {
  ExtensionStatus,
  PopupMessage,
  PopupReply,
} from "../../src/lib/popup-protocol.ts";

interface StorageChangeLike {
  newValue?: unknown;
}

const formatLocalTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    second: "2-digit",
  });
};

const statusLabel = (status: ExtensionStatus): string => {
  if (status.paused) {
    return "Paused";
  }
  if (status.syncing) {
    return "Importing…";
  }
  if (status.connected) {
    return "Connected";
  }
  if (status.socket === "connecting" || status.socket === "open") {
    return "Connecting…";
  }
  return "Waiting for Linkrove app";
};

const statusDotClass = (status: ExtensionStatus): string => {
  if (status.paused) {
    return "dot dot-paused";
  }
  if (status.connected) {
    return "dot dot-open";
  }
  if (status.socket === "connecting" || status.socket === "open") {
    return "dot dot-connecting";
  }
  return "dot dot-closed";
};

const requestState = async (): Promise<PopupReply | null> => {
  const message: PopupMessage = { kind: "bmkGetState" };
  try {
    const raw: unknown = await browser.runtime.sendMessage<
      PopupMessage,
      PopupReply | undefined
    >(message);
    return isPopupReply(raw) ? raw : null;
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

const formatLogsForClipboard = (entries: readonly LogEntry[]): string =>
  entries
    .map(
      (entry) =>
        `${formatLocalTime(entry.at)} [${entry.level}] ${entry.message}`
    )
    .join("\n");

interface DiagnosticsSectionProps {
  readonly copied: boolean;
  readonly logs: readonly LogEntry[];
  readonly onCopy: () => void;
  readonly onToggle: () => void;
  readonly open: boolean;
}

const DiagnosticsSection = ({
  copied,
  logs,
  onCopy,
  onToggle,
  open,
}: DiagnosticsSectionProps) => (
  <section className="diagnostics">
    <div className="diagnostics-bar">
      <button
        aria-expanded={open}
        className="diagnostics-toggle"
        onClick={onToggle}
        type="button"
      >
        <span aria-hidden="true" className="chevron">
          {open ? "▾" : "▸"}
        </span>
        <span>Diagnostics</span>
        {logs.length > 0 && <span className="log-count">{logs.length}</span>}
      </button>
      {open && (
        <button
          className="btn-ghost"
          disabled={logs.length === 0}
          onClick={onCopy}
          type="button"
        >
          {copied ? "Copied" : "Copy logs"}
        </button>
      )}
    </div>

    {open && (
      <ul className="log">
        {logs.toReversed().map((entry) => (
          <li className={`log-${entry.level}`} key={entry.id}>
            <span className="mono">{formatLocalTime(entry.at)}</span>{" "}
            <span>{entry.message}</span>
          </li>
        ))}
        {logs.length === 0 && <li className="muted">No recent activity.</li>}
      </ul>
    )}
  </section>
);

interface UnavailableViewProps {
  readonly error: string | null;
  readonly loading: boolean;
  readonly onRetry: () => void;
}

const UnavailableView = ({ error, loading, onRetry }: UnavailableViewProps) => (
  <main className="popup-root">
    <header className="popup-header">
      <h1>Linkrove</h1>
    </header>
    {loading && error === null ? (
      <p className="muted">Connecting to the extension…</p>
    ) : (
      <div className="fallback-state">
        <p className="error" role="alert">
          {error ?? "Extension background is unavailable."}
        </p>
        <button className="btn-primary" onClick={onRetry} type="button">
          Retry
        </button>
      </div>
    )}
  </main>
);

const PopupApp = () => {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [diagnosticsOverride, setDiagnosticsOverride] = useState<
    boolean | null
  >(null);
  const [copied, setCopied] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const requestSeqRef = useRef<number>(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;

    const reply = await requestState();
    if (!mountedRef.current || seq !== requestSeqRef.current) {
      return;
    }

    if (reply === null) {
      setError("Could not reach extension background worker.");
    } else {
      setLogs(reply.logs);
      setError(reply.error);
      if (reply.status !== null) {
        setStatus(reply.status);
        setLoading(false);
        return;
      }
    }

    const stored = await loadStoredStatus();
    if (!mountedRef.current || seq !== requestSeqRef.current) {
      return;
    }
    setStatus(stored);
    setLoading(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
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
      mountedRef.current = false;
      browser.storage.onChanged.removeListener(listener);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [refresh]);

  const sendAction = async (message: PopupMessage): Promise<void> => {
    try {
      const raw: unknown = await browser.runtime.sendMessage<
        PopupMessage,
        PopupReply | undefined
      >(message);
      if (!mountedRef.current) {
        return;
      }
      if (!isPopupReply(raw)) {
        setError("Extension background did not return a valid response.");
        return;
      }
      setError(raw.error);
      setLogs(raw.logs);
      if (raw.status !== null) {
        setStatus(raw.status);
      }
      await refresh();
    } catch (error_) {
      if (!mountedRef.current) {
        return;
      }
      setError(error_ instanceof Error ? error_.message : "Action failed.");
    }
  };

  const handleCopyLogs = async (): Promise<void> => {
    if (logs.length === 0) {
      return;
    }
    try {
      await navigator.clipboard.writeText(formatLogsForClipboard(logs));
      if (!mountedRef.current) {
        return;
      }
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setCopied(false);
        }
      }, 1500);
    } catch {
      if (mountedRef.current) {
        setError("Could not copy logs to clipboard.");
      }
    }
  };

  if (status === null) {
    return (
      <UnavailableView
        error={error}
        loading={loading}
        onRetry={() => {
          setLoading(true);
          setError(null);
          void refresh();
        }}
      />
    );
  }

  const hasError = status.lastError !== null || error !== null;
  const diagnosticsOpen = diagnosticsOverride ?? hasError;

  return (
    <main className="popup-root">
      <header className="popup-header">
        <h1>Linkrove</h1>
        <span className="browser-pill">
          {status.browser ?? "unknown browser"}
        </span>
      </header>

      <section aria-live="polite" className="status-card">
        <div className="status-row">
          <span aria-hidden="true" className={statusDotClass(status)} />
          <span className="status-label">{statusLabel(status)}</span>
        </div>

        <dl className="stats">
          <dt>Desktop</dt>
          <dd>{status.deviceName ?? "—"}</dd>
          <dt>Last sync</dt>
          <dd>
            {status.lastSyncedAt === null
              ? "—"
              : formatLocalTime(status.lastSyncedAt)}
          </dd>
        </dl>
      </section>

      {status.paused && (
        <p className="warning" role="alert">
          Importing is paused in the Linkrove desktop app.
        </p>
      )}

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

      <div className="actions">
        <button
          className="btn-primary"
          disabled={!status.connected || status.syncing}
          onClick={() => {
            void sendAction({ kind: "bmkSyncNow" });
          }}
          type="button"
        >
          {status.syncing ? "Syncing…" : "Sync now"}
        </button>
      </div>

      <DiagnosticsSection
        copied={copied}
        logs={logs}
        onCopy={() => {
          void handleCopyLogs();
        }}
        onToggle={() => {
          setDiagnosticsOverride(!diagnosticsOpen);
        }}
        open={diagnosticsOpen}
      />
    </main>
  );
};

export default PopupApp;
