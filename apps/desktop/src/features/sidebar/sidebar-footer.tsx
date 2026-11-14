// SidebarFooter: the design's sync line (pulsing status dot + relay/local
// label) and user row (avatar initials, device name, settings gear).
import { sync as syncQueries } from "@bookmark/schema/queries";

import { useAppStore } from "../../livestore/store";

interface SidebarFooterProps {
  readonly deviceName: string | null;
  readonly onOpenSettings: () => void;
}

const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/u).slice(0, 2);
  if (words.length === 0 || words[0] === "") {
    return "BM";
  }
  return words.map((word) => word.charAt(0).toUpperCase()).join("");
};

export const SidebarFooter = ({
  deviceName,
  onOpenSettings,
}: SidebarFooterProps) => {
  const status = useAppStore().useSyncStatus();
  const peers = useAppStore().useQuery(syncQueries.peers());
  const synced = status.isSynced;
  const label = synced
    ? "Synced just now"
    : `Syncing · ${String(status.pendingCount)} pending`;
  const via = peers.length > 0 ? "relay" : "local";
  const name = deviceName ?? "This library";
  return (
    <div className="mt-auto flex flex-col gap-1.5">
      <div className="text-ink-faint flex items-center gap-2 px-2.5 text-[11.5px]">
        <span
          className={`inline-block size-[7px] rounded-full ${
            synced ? "bg-fresh dot-pulse" : "dot-pulse bg-amber-400"
          }`}
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="text-[11px] font-medium">{via}</span>
      </div>
      <div className="border-line flex items-center gap-2.5 border-t px-1.5 pt-2.5 pb-1">
        <span className="bg-ink text-canvas flex size-7 items-center justify-center rounded-full text-[10.5px] font-semibold">
          {initialsOf(name)}
        </span>
        <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-medium">
          {name}
        </span>
        <button
          aria-label="Settings"
          className="text-ink-faint hover:text-ink hover:bg-ink/5 rounded-md p-1"
          onClick={onOpenSettings}
          type="button"
        >
          <svg
            aria-hidden
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.7"
            viewBox="0 0 24 24"
          >
            <circle cx="12" cy="12" r="3.2" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
          </svg>
        </button>
      </div>
    </div>
  );
};
