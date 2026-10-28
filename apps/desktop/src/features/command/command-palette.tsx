// ⌘K palette: fuzzy jump to a bookmark (cmdk filtering over the local tree),
// Enter opens the URL in the system browser. Rendered as a fixed overlay with
// plain Command (cmdk's Dialog wrapper would escape Tailwind scoping).
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { Command } from "cmdk";
import { useMemo } from "react";

import { useAppStore } from "../../livestore/store";

interface PaletteEntry {
  id: string;
  title: string;
  url: string;
}

interface CommandPaletteProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

export const CommandPalette = ({ onOpenChange, open }: CommandPaletteProps) => {
  const store = useAppStore();
  const rows = store.useQuery(bookmarkQueries.tree());
  const entries = useMemo<PaletteEntry[]>(() => {
    const result: PaletteEntry[] = [];
    for (const row of rows) {
      if (row.kind !== "bookmark" || row.url === null) {
        continue;
      }
      result.push({ id: row.id, title: row.title, url: row.url });
    }
    return result;
  }, [rows]);

  if (!open) {
    return null;
  }

  return (
    <div className="app-no-drag fixed inset-0 z-50">
      <div
        aria-hidden
        className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
        onClick={() => onOpenChange(false)}
      />
      <Command
        className="border-line bg-surface shadow-float absolute top-24 left-1/2 w-[min(560px,90vw)] -translate-x-1/2 overflow-hidden rounded-2xl border"
        loop
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onOpenChange(false);
          }
        }}
      >
        <Command.Input
          className="border-line text-ink placeholder-ink-faint w-full border-b bg-transparent p-3.5 text-sm outline-none"
          placeholder="Jump to bookmark…"
        />
        <Command.List className="max-h-72 overflow-auto p-1.5">
          <Command.Empty className="text-ink-faint p-3 text-sm">
            No matching bookmarks.
          </Command.Empty>
          {entries.map((entry) => (
            <Command.Item
              className="text-ink-soft data-[selected=true]:bg-surface-muted data-[selected=true]:text-ink cursor-pointer rounded-xl px-3 py-2 text-sm"
              key={entry.id}
              onSelect={() => {
                onOpenChange(false);
                window.open(entry.url, "_blank", "noopener");
              }}
              value={`${entry.title} ${entry.url}`}
            >
              <span className="truncate">{entry.title}</span>
              <span className="text-ink-faint ml-auto truncate pl-4 text-xs">
                {entry.url}
              </span>
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </div>
  );
};
