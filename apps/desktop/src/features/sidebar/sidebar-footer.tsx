// SidebarFooter: merged Sync + Browser Sources pill with an on-demand
// popover, plus the pinned device/user row at the bottom of the rail.
import { ChevronUp, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useOwnerSyncStatus, useSyncSnapshot } from "../../evolu/store";
import type { SourceView } from "../../lib/library";
import {
  BrandIcon,
  SourceStatusDot,
  resolveBrowserSources,
} from "./browser-section";

interface SidebarFooterProps {
  readonly connectedClientIds: ReadonlySet<string>;
  readonly deviceName: string | null;
  readonly onOpenSettings: () => void;
  readonly sourceRows: readonly SourceView[];
}

const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/u).slice(0, 2);
  if (words.length === 0 || words[0] === "") {
    return "BM";
  }
  return words.map((word) => word.charAt(0).toUpperCase()).join("");
};

const syncLabelOf = (type: string): string => {
  switch (type) {
    case "Synced": {
      return "Synced";
    }
    case "Syncing": {
      return "Syncing…";
    }
    case "Disconnected": {
      return "Reconnecting…";
    }
    case "Error": {
      return "Sync error";
    }
    default: {
      return "Local only";
    }
  }
};

const syncDetailOf = (type: string): string => {
  switch (type) {
    case "Synced": {
      return "Local + Relay";
    }
    case "Syncing": {
      return "Syncing relay…";
    }
    case "Disconnected": {
      return "Offline / retrying";
    }
    case "Error": {
      return "Relay error";
    }
    default: {
      return "Local only";
    }
  }
};

export const SidebarFooter = ({
  connectedClientIds,
  deviceName,
  onOpenSettings,
  sourceRows,
}: SidebarFooterProps) => {
  const status = useOwnerSyncStatus();
  const syncSnapshot = useSyncSnapshot();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const footerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const { target } = event;
      if (
        footerRef.current !== null &&
        target instanceof Node &&
        !footerRef.current.contains(target)
      ) {
        setPopoverOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  const synced = status.type === "Synced";
  const connectedPeers = syncSnapshot.pairedPeers.filter(
    (peer) => peer.connected
  ).length;
  const label = syncLabelOf(status.type);
  let detail = syncDetailOf(status.type);
  if (connectedPeers > 0) {
    detail =
      connectedPeers === 1 ? "1 peer" : `${String(connectedPeers)} peers`;
  }
  const sources = resolveBrowserSources(sourceRows, connectedClientIds);
  const name = deviceName ?? "This library";

  return (
    <div
      className="relative mt-auto flex shrink-0 flex-col gap-1.5 pt-2"
      ref={footerRef}
    >
      {popoverOpen ? (
        <div
          aria-label="Sync and browser sources"
          className="border-line bg-surface shadow-float app-no-drag absolute right-0 bottom-full left-0 z-30 mb-1.5 flex flex-col gap-1 rounded-xl border p-2"
          role="dialog"
        >
          <div className="text-ink-faint flex items-center justify-between px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.07em] uppercase">
            <span>Browser Sources</span>
            <span>{String(sources.length)}</span>
          </div>
          {sources.length === 0 ? (
            <p className="text-ink-faint px-1.5 py-1 text-[11px]">
              No browsers paired yet.
            </p>
          ) : (
            sources.map((source) => (
              <div
                className="text-ink flex items-center gap-2 rounded-lg px-1.5 py-1 text-[12px]"
                key={source.id}
              >
                <SourceStatusDot live={source.live} />
                <BrandIcon className="size-3.5" src={source.icon} />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {source.name}
                </span>
                <span className="text-ink-faint text-[10.5px]">
                  {source.when}
                </span>
              </div>
            ))
          )}
          <button
            className="border-line text-ink-soft hover:bg-ink/5 hover:text-ink mt-0.5 flex items-center gap-1.5 border-t px-1.5 pt-1.5 pb-0.5 text-[11.5px] font-medium"
            onClick={() => {
              setPopoverOpen(false);
              onOpenSettings();
            }}
            type="button"
          >
            <Settings className="size-3.5" strokeWidth={1.7} />
            <span>Manage sources in Settings</span>
          </button>
        </div>
      ) : null}

      <button
        aria-expanded={popoverOpen}
        aria-live="polite"
        className="border-line/80 bg-surface/75 hover:border-line hover:bg-surface app-no-drag flex w-full items-center gap-2 rounded-[9px] border px-2.5 py-1.5 text-left text-[11.5px] transition-colors"
        onClick={() => {
          setPopoverOpen((previous) => !previous);
        }}
        role="status"
        type="button"
      >
        <span
          className={`inline-block size-[7px] shrink-0 rounded-full ${
            synced
              ? "dot-pulse bg-[var(--color-fresh)]"
              : "dot-pulse bg-[var(--color-warn)]"
          }`}
        />
        <span className="text-ink font-semibold">{label}</span>
        <span className="ml-auto flex items-center gap-1">
          {sources.length === 0 ? (
            <span className="text-ink-faint text-[10.5px]">No browsers</span>
          ) : (
            sources.slice(0, 3).map((source) => (
              <span
                className="bg-surface-muted text-ink-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                key={source.id}
                title={`${source.name}: ${source.when}`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    source.live ? "bg-[var(--color-fresh)]" : "bg-ink-faint/60"
                  }`}
                />
                <BrandIcon className="size-3" src={source.icon} />
              </span>
            ))
          )}
          <ChevronUp
            aria-hidden
            className={`text-ink-faint size-3 transition-transform duration-150 ${
              popoverOpen ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>

      <div className="border-line flex items-center gap-2 border-t px-1 pt-2">
        <span className="bg-ink text-on-ink flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold">
          {initialsOf(name)}
        </span>
        <span className="text-ink min-w-0 flex-1 truncate text-[12px] font-semibold">
          {name}
        </span>
        <span className="text-ink-faint shrink-0 text-[10.5px]">{detail}</span>
      </div>
    </div>
  );
};
