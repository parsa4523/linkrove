// Collection field of the bookmark sheet — the picker row plus its popover
// option tree. Supports outside-click dismissal, arrow-key navigation, quick
// search filtering, and inline collection creation. Escape calls
// preventDefault() so SheetShell knows the key was consumed.
import { useEffect, useMemo, useRef, useState } from "react";

import { CollectionPicker } from "../../../ui/collection-picker";
import { toneColorOf } from "../../sidebar/collection-palette";
import { CollectionOptions } from "./collection-options";
import type { CollectionOptionNode } from "./collection-options";
import type { TreeRow } from "./commits";

interface CollectionFieldProps {
  readonly collections: CollectionOptionNode[];
  readonly collectionId: string | null;
  readonly excluded: ReadonlySet<string>;
  readonly onCreateCollection?: (title: string) => void;
  readonly onPick: (collectionId: string | null) => void;
  readonly treeRows: readonly TreeRow[];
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

const nextOptionIndex = (
  activeIndex: number,
  delta: number,
  count: number
): number => {
  if (activeIndex === -1) {
    return delta > 0 ? 0 : count - 1;
  }
  return (activeIndex + delta + count) % count;
};

const filterTree = (
  nodes: readonly CollectionOptionNode[],
  needle: string
): CollectionOptionNode[] => {
  if (needle === "") {
    return [...nodes];
  }
  const result: CollectionOptionNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTree(node.children, needle);
    const label = (node.title === "" ? "Untitled" : node.title).toLowerCase();
    if (label.includes(needle) || filteredChildren.length > 0) {
      result.push({ ...node, children: filteredChildren });
    }
  }
  return result;
};

export const CollectionField = ({
  collections,
  collectionId,
  excluded,
  onCreateCollection,
  onPick,
  treeRows,
}: CollectionFieldProps) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(false);

  const needle = filter.trim().toLowerCase();
  const visibleCollections = useMemo(
    () => filterTree(collections, needle),
    [collections, needle]
  );

  useEffect(() => {
    const triggerButton =
      triggerRef.current?.querySelector<HTMLElement>("button");
    if (open) {
      wasOpen.current = true;
      setFilter("");
      if (searchRef.current === null) {
        const firstOption =
          listRef.current?.querySelector<HTMLElement>('[role="option"]');
        firstOption?.focus();
      } else {
        searchRef.current.focus();
      }
      return;
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      triggerButton?.focus();
    }
  }, [open]);

  // Outside click / pointerdown closes the popover cleanly.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (
        containerRef.current !== null &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const onPopoverKeyDown = (event: {
    readonly defaultPrevented: boolean;
    readonly key: string;
    readonly preventDefault: () => void;
    readonly stopPropagation: () => void;
  }): void => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    const options = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="option"]:not([disabled])'
      ) ?? []),
    ];
    if (options.length === 0) {
      return;
    }
    event.preventDefault();
    const activeIndex = options.indexOf(
      document.activeElement as HTMLButtonElement
    );
    if (event.key === "Home") {
      options[0]?.focus();
      return;
    }
    if (event.key === "End") {
      options.at(-1)?.focus();
      return;
    }
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex = nextOptionIndex(activeIndex, delta, options.length);
    options[nextIndex]?.focus();
  };

  const canCreateInline =
    onCreateCollection !== undefined &&
    filter.trim() !== "" &&
    !treeRows.some((row) => (row.title ?? "").trim().toLowerCase() === needle);

  return (
    <div className="relative w-full" ref={containerRef}>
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
          className="border-line bg-surface shadow-float absolute top-full left-0 z-20 mt-1 max-h-60 w-full overflow-auto rounded-xl border p-1.5"
          onKeyDown={onPopoverKeyDown}
          ref={listRef}
          role="listbox"
        >
          {treeRows.length > 4 || onCreateCollection !== undefined ? (
            <input
              aria-label="Filter collections"
              className="border-line bg-sunk text-ink placeholder:text-ink-3 focus:border-accent mb-1 w-full rounded-lg border px-2.5 py-1 text-xs outline-none"
              onChange={(event) => {
                setFilter(event.target.value);
              }}
              placeholder="Filter or create collection…"
              ref={searchRef}
              type="text"
              value={filter}
            />
          ) : null}
          {needle === "" || "no collection".includes(needle) ? (
            <button
              aria-selected={collectionId === null}
              className={`flex w-full items-center gap-2 truncate rounded-md px-2 py-1.5 text-left text-sm ${
                collectionId === null
                  ? "bg-accent-soft font-medium text-[var(--color-accent-deep)]"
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
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ background: toneColorOf(null) }}
              />
              <span className="truncate">No collection</span>
            </button>
          ) : null}
          <CollectionOptions
            collections={visibleCollections}
            collectionId={collectionId}
            depth={0}
            excluded={excluded}
            onPick={(picked: string) => {
              onPick(picked);
              setOpen(false);
            }}
          />
          {canCreateInline ? (
            <button
              className="border-line text-accent hover:bg-accent-soft mt-1 w-full truncate rounded-md border-t px-2 py-1.5 text-left text-xs font-medium"
              onClick={() => {
                onCreateCollection(filter.trim());
                setOpen(false);
              }}
              role="option"
              type="button"
            >
              + Create “{filter.trim()}”
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
