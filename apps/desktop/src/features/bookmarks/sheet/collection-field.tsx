// Collection field of the bookmark sheet — the picker row plus its popover
// option tree. Picking commits nodeMoved via the parent's onPick. The popover
// is a listbox; its Escape handler calls preventDefault() so the SheetShell
// knows the key was consumed and the sheet stays open (shell contract).
import { useEffect, useRef, useState } from "react";

import { CollectionPicker } from "../../../ui/collection-picker";
import { toneColorOf } from "../../sidebar/collection-palette";
import { CollectionOptions } from "./collection-options";
import type { CollectionOptionNode } from "./collection-options";
import type { TreeRow } from "./commits";

interface CollectionFieldProps {
  readonly collections: CollectionOptionNode[];
  readonly collectionId: string | null;
  readonly excluded: ReadonlySet<string>;
  readonly treeRows: readonly TreeRow[];
  readonly onPick: (collectionId: string | null) => void;
}

const titleOf = (
  collectionId: string | null,
  treeRows: readonly TreeRow[]
): string => {
  if (collectionId === null) {
    return "No collection";
  }
  const match = treeRows.find((row) => row.id === collectionId);
  if (match === undefined || (match.title ?? "") === "") {
    return "Untitled";
  }
  return match.title ?? "";
};

export const CollectionField = ({
  collections,
  collectionId,
  excluded,
  treeRows,
  onPick,
}: CollectionFieldProps) => {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    // The ref lands on a display:contents wrapper (CollectionPicker owns the
    // button), so focus the button inside it, not the wrapper.
    const triggerButton =
      triggerRef.current?.querySelector<HTMLElement>("button");
    if (open) {
      wasOpen.current = true;
      const firstOption = listRef.current?.querySelector<HTMLElement>("button");
      firstOption?.focus();
      return;
    }
    // Refocus the trigger only when the popover closes, not on first mount.
    if (wasOpen.current) {
      wasOpen.current = false;
      triggerButton?.focus();
    }
  }, [open]);

  // Escape stops here: preventDefault marks the key consumed so the sheet's
  // window listener (SheetShell contract) leaves the sheet open.
  const onPopoverKeyDown = (event: {
    readonly defaultPrevented: boolean;
    readonly key: string;
    readonly preventDefault: () => void;
  }): void => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <span className="contents" ref={triggerRef}>
        <CollectionPicker
          expanded={open}
          label={titleOf(collectionId, treeRows)}
          onClick={() => {
            setOpen((previous) => !previous);
          }}
          toneColor={toneColorOf(collectionId)}
        />
      </span>
      {open ? (
        <div
          className="border-line bg-surface shadow-float absolute top-full left-0 z-10 mt-1 w-full overflow-auto rounded-xl border p-1"
          onKeyDown={onPopoverKeyDown}
          ref={listRef}
          role="listbox"
        >
          <button
            aria-selected={collectionId === null}
            className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${
              collectionId === null
                ? "bg-accent-soft text-accent-deep font-medium"
                : "text-ink-2 hover:bg-sunk"
            }`}
            disabled={excluded.has("")}
            onClick={() => {
              onPick(null);
              setOpen(false);
            }}
            role="option"
            type="button"
          >
            No collection
          </button>
          <CollectionOptions
            collections={collections}
            collectionId={collectionId}
            depth={0}
            excluded={excluded}
            onPick={(picked: string) => {
              onPick(picked);
              setOpen(false);
            }}
          />
        </div>
      ) : null}
    </div>
  );
};
