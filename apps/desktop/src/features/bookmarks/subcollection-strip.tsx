// SubcollectionStrip: the chips row above the wall listing the current
// collection's direct child collections (tone dot, name, count) — making the
// hierarchy visible on the primary surface. Clicking a chip navigates into it;
// right-clicking offers the same new-collection-inside / rename actions as the
// sidebar row.
import { Folder } from "lucide-react";
import { tv } from "tailwind-variants";

import { ContextMenuFrame } from "../../ui/context-menu";
import { CollectionContextMenu } from "../context-menu/collection-context-menu";
import type { CollectionMenuHandlers } from "../context-menu/collection-context-menu";
import { dataAttributeOf } from "../context-menu/target-of";

const subcollectionStripVariants = tv({
  slots: {
    chip: "border-line bg-surface text-ink hover:border-accent/45 hover:bg-accent-soft inline-flex cursor-pointer items-center gap-1.75 rounded-full border py-1.75 pr-3.25 pl-2.5 font-sans text-sm leading-none font-medium",
    count: "text-ink-faint text-xs",
    dot: "size-2 flex-none rounded-full",
    strip: "flex flex-wrap gap-2 px-4 pt-3",
  },
});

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
}: SubcollectionStripProps) => {
  if (chips.length === 0) {
    return null;
  }
  const styles = subcollectionStripVariants();
  return (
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
        className: styles.strip(),
        role: "navigation",
      }}
    >
      {chips.map((chip) => (
        <button
          className={styles.chip()}
          data-collection-id={chip.id}
          key={chip.id}
          onClick={() => {
            onSelect(chip.id);
          }}
          type="button"
        >
          <span
            aria-hidden
            className={styles.dot()}
            style={{ backgroundColor: chip.toneColor }}
          />
          <span className="truncate">{chip.title}</span>
          <span className={styles.count()}>{String(chip.count)}</span>
          <Folder aria-hidden className="size-3.5 shrink-0 opacity-60" />
        </button>
      ))}
    </ContextMenuFrame>
  );
};
