// Collection field of the bookmark sheet — the picker row plus its popover
// option tree. Picking commits nodeMoved via the parent's onPick.
import { useState } from "react";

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
  if (match === undefined || match.title === "") {
    return "Untitled";
  }
  return match.title;
};

export const CollectionField = ({
  collections,
  collectionId,
  excluded,
  treeRows,
  onPick,
}: CollectionFieldProps) => {
  const [open, setOpen] = useState(false);
  const count = treeRows.filter(
    (row) => row.parentId === collectionId && row.kind === "bookmark"
  ).length;
  return (
    <div className="relative">
      <CollectionPicker
        count={count === 0 ? undefined : count}
        label={titleOf(collectionId, treeRows)}
        onClick={() => {
          setOpen((previous) => !previous);
        }}
        toneColor={toneColorOf(collectionId)}
      />
      {open ? (
        <div className="border-line bg-surface shadow-float absolute top-full left-0 z-10 mt-1 w-full overflow-auto rounded-xl border p-1">
          <button
            className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${
              collectionId === null
                ? "bg-accent-soft text-accent font-medium"
                : "text-ink-2 hover:bg-sunk"
            }`}
            disabled={excluded.has("")}
            onClick={() => {
              onPick(null);
              setOpen(false);
            }}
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
