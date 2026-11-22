// SidebarFooter: the design's sync line (pulsing status dot + relay/local
// label) and user row (avatar initials, device name, settings gear).
import { useOwnerSyncStatus } from "../../evolu/store";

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
  const status = useOwnerSyncStatus();
  const synced = status.type === "Synced";
  const label = (() => {
    switch (status.type) {
      case "Synced": {
        return "Synced just now";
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
  })();
  const name = deviceName ?? "This library";
  return (
    <div className="sticky bottom-0 mt-auto flex flex-col gap-1.5 pb-3">
      <div
        aria-live="polite"
        className="text-ink-faint flex items-center gap-2 px-2.5 text-[12px]"
        role="status"
      >
        <span
          className={`inline-block size-[7px] rounded-full ${
            synced
              ? "dot-pulse bg-[var(--color-fresh)]"
              : "dot-pulse bg-[var(--color-warn)]"
          }`}
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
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
            <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
          </svg>
        </button>
      </div>
    </div>
  );
};
