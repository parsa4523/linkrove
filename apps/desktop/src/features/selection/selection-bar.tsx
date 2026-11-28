// SelectionBar: the floating batch-action bar that appears when the wall
// holds a selection — count, Move to collection menu, Archive, Clear.
import { Archive, X } from "lucide-react";

import { MenuKit } from "../../ui/menu-kit";
import type { MenuKitItem } from "../../ui/menu-kit";

export interface CollectionOption {
  readonly count: number;
  readonly id: string;
  readonly title: string;
}

interface SelectionBarProps {
  readonly collections: readonly CollectionOption[];
  readonly count: number;
  readonly onArchive: () => void;
  readonly onClear: () => void;
  readonly onMoveTo: (collectionId: string | null) => void;
}

export const SelectionBar = ({
  collections,
  count,
  onArchive,
  onClear,
  onMoveTo,
}: SelectionBarProps) => (
  <div
    aria-label="Selection actions"
    className="border-line bg-surface shadow-float fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-2"
    role="toolbar"
  >
    <span className="text-ink-2 ml-1 text-[13px] font-semibold">
      {String(count)} selected
    </span>
    <MenuKit
      items={[
        { id: "__root__", label: "Library (root)" },
        ...collections.map((collection): MenuKitItem => ({
          id: collection.id,
          label:
            collection.count > 0
              ? `${collection.title} (${String(collection.count)})`
              : collection.title,
        })),
      ]}
      label="Move selection to collection"
      onSelect={(id) => {
        onMoveTo(id === "__root__" ? null : id);
      }}
      triggerLabel="Move to…"
    />
    <button
      className="text-ink-2 hover:bg-ink/5 hover:text-ink flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium"
      onClick={onArchive}
      type="button"
    >
      <Archive className="size-3.5" strokeWidth={1.8} />
      Archive
    </button>
    <button
      aria-label="Clear selection"
      className="text-ink-faint hover:bg-ink/5 hover:text-ink rounded-full p-1.5"
      onClick={onClear}
      type="button"
    >
      <X className="size-4" strokeWidth={1.8} />
    </button>
  </div>
);
