// SubcollectionStrip: the chips row above the wall listing the current
// collection's direct child collections (tone dot, name, count) — making the
// hierarchy visible on the primary surface. Clicking a chip navigates into it;
// right-clicking offers the same new-collection-inside / rename actions as the
// sidebar row.
import { Folder } from "lucide-react";

import { ContextMenuFrame } from "../../ui/context-menu";
import { CollectionContextMenu } from "../context-menu/collection-context-menu";
import type { CollectionMenuHandlers } from "../context-menu/collection-context-menu";
import { dataAttributeOf } from "../context-menu/target-of";

export interface SubcollectionChip {
  readonly count: number;
  readonly id: string;
  readonly title: string;
  readonly toneColor: string;
}

interface SubcollectionStripProps extends CollectionMenuHandlers {
  readonly chips: readonly SubcollectionChip[];
  readonly onSelect: (collectionId: string) => void;
}

export const SubcollectionStrip = ({
  chips,
  onCreateChild,
  onSelect,
  onStartRename,
}: SubcollectionStripProps) =>
  chips.length === 0 ? null : (
    <ContextMenuFrame<string>
      menu={(collectionId) => (
        <CollectionContextMenu
          collectionId={collectionId}
          onCreateChild={onCreateChild}
          onStartRename={onStartRename}
        />
      )}
      targetOf={(element) => dataAttributeOf(element, "data-collection-id")}
      triggerProps={{
        "aria-label": "Subcollections",
        className: "subcol-strip",
        role: "navigation",
      }}
    >
      {chips.map((chip) => (
        <button
          className="subcol-chip"
          data-collection-id={chip.id}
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
    </ContextMenuFrame>
  );
