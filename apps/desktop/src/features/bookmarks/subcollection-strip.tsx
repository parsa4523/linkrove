// SubcollectionStrip: the chips row above the wall listing the current
// collection's direct child collections (tone dot, name, count) — making the
// hierarchy visible on the primary surface. Clicking a chip navigates into it.
import { Folder } from "lucide-react";

export interface SubcollectionChip {
  readonly count: number;
  readonly id: string;
  readonly title: string;
  readonly toneColor: string;
}

interface SubcollectionStripProps {
  readonly chips: readonly SubcollectionChip[];
  readonly onSelect: (collectionId: string) => void;
}

export const SubcollectionStrip = ({
  chips,
  onSelect,
}: SubcollectionStripProps) =>
  chips.length === 0 ? null : (
    <div className="subcol-strip" role="navigation" aria-label="Subcollections">
      {chips.map((chip) => (
        <button
          className="subcol-chip"
          key={chip.id}
          onClick={() => {
            onSelect(chip.id);
          }}
          type="button"
        >
          <span
            aria-hidden
            className="sc-dot"
            style={{ backgroundColor: chip.toneColor }}
          />
          <span className="truncate">{chip.title}</span>
          <span className="sc-n">{String(chip.count)}</span>
          <Folder aria-hidden className="size-3.5 shrink-0 opacity-60" />
        </button>
      ))}
    </div>
  );
