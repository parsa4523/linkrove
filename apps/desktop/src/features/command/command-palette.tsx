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
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden
        className="absolute inset-0 bg-black/60"
        onClick={() => onOpenChange(false)}
      />
      <Command
        className="absolute top-24 left-1/2 w-[min(560px,90vw)] -translate-x-1/2 overflow-hidden rounded-lg border border-neutral-700 bg-neutral-900 shadow-2xl"
        loop
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onOpenChange(false);
          }
        }}
      >
        <Command.Input
          className="w-full border-b border-neutral-800 bg-transparent p-3 text-sm text-neutral-100 placeholder-neutral-600 outline-none"
          placeholder="Jump to bookmark…"
        />
        <Command.List className="max-h-72 overflow-auto p-1">
          <Command.Empty className="p-3 text-sm text-neutral-500">
            No matching bookmarks.
          </Command.Empty>
          {entries.map((entry) => (
            <Command.Item
              className="cursor-pointer rounded px-3 py-2 text-sm text-neutral-300 data-[selected=true]:bg-neutral-800 data-[selected=true]:text-neutral-100"
              key={entry.id}
              onSelect={() => {
                onOpenChange(false);
                window.open(entry.url, "_blank", "noopener");
              }}
              value={`${entry.title} ${entry.url}`}
            >
              <span className="truncate">{entry.title}</span>
              <span className="ml-auto truncate pl-4 text-xs text-neutral-500">
                {entry.url}
              </span>
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </div>
  );
};
