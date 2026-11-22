// ⌘K palette — results (PaletteRow) + Commands section (PaletteCmd) over the
// dimmed wall, per the approved Command-palette frame. cmdk drives filtering +
// keyboard selection (data-selected drives the row styles in index.css).
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { Command } from "cmdk";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";

import { useQuery } from "../../evolu/store";
import { POP_SPRING, SCRIM_FADE } from "../../ui/motion";

export interface PaletteEntry {
  id: string;
  title: string;
  url: string;
}

interface CommandPaletteProps {
  readonly onCreateBookmark: () => void;
  readonly onCreateCollection: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenSettings: () => void;
  /** ⌘↵ on a result row — reveal in the wall; affordance hidden when absent. */
  readonly onReveal?: (entry: PaletteEntry) => void;
  readonly onToggleView: () => void;
  readonly open: boolean;
}

const noopSelect = (): void => {
  // Disabled row: no selection model exists yet (future multi-select).
};

const glyphProps = {
  "aria-hidden": true,
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  strokeWidth: 1.8,
  viewBox: "0 0 24 24",
};

const NewBookmarkGlyph = (): ReactElement => (
  <svg {...glyphProps}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const NewCollectionGlyph = (): ReactElement => (
  <svg {...glyphProps}>
    <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.6a1.5 1.5 0 0 1 1.06.44l1.4 1.4a.5.5 0 0 0 .35.16H19A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11Z" />
    <path d="M12 10.5v5M9.5 13h5" />
  </svg>
);

const GridGlyph = (): ReactElement => (
  <svg {...glyphProps}>
    <rect height="7" rx="1.5" width="7" x="4" y="4" />
    <rect height="7" rx="1.5" width="7" x="13" y="4" />
    <rect height="7" rx="1.5" width="7" x="4" y="13" />
    <rect height="7" rx="1.5" width="7" x="13" y="13" />
  </svg>
);

const ArchiveGlyph = (): ReactElement => (
  <svg {...glyphProps}>
    <rect height="4" rx="1" width="18" x="3" y="3" />
    <path d="M5 7v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7M10 12h4" />
  </svg>
);

const SettingsGlyph = (): ReactElement => (
  <svg {...glyphProps}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.66.28 1.1.92 1.03 1.63" />
  </svg>
);

export const CommandPalette = ({
  onCreateBookmark,
  onCreateCollection,
  onOpenChange,
  onOpenSettings,
  onReveal,
  onToggleView,
  open,
}: CommandPaletteProps) => {
  const [rawTerm, setRawTerm] = useState("");
  const [term, setTerm] = useState("");
  // cmdk owns per-keystroke filtering of the command list; the query term
  // debounces so each keystroke does not re-run the LIKE search.
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(rawTerm.trim());
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [rawTerm]);

  const rows = useQuery(bookmarkQueries.search(term));
  const entries = useMemo<PaletteEntry[]>(
    () =>
      rows.map((row) => ({
        id: row.id,
        title: row.title ?? "",
        url: row.url ?? "",
      })),
    [rows]
  );

  // Dialog semantics: remember what had focus before the palette opened and
  // hand it back when the palette closes/unmounts.
  const previousFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
  }, [open]);
  useEffect(
    () => () => {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    },
    []
  );

  return (
    <AnimatePresence>
      {open ? (
        <div className="app-no-drag fixed inset-0 z-50">
          <motion.div
            animate={{ opacity: 1 }}
            aria-hidden
            className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            onClick={() => onOpenChange(false)}
            transition={SCRIM_FADE}
          />
          {/* x: "-50%" lives in style so motion composes the centering into its
            transform; a translateX() class would be clobbered by motion. */}
          <motion.div
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="absolute top-[96px] left-1/2"
            exit={{ opacity: 0, scale: 0.96, y: -6 }}
            initial={{ opacity: 0, scale: 0.96, y: -6 }}
            style={{ transformOrigin: "top center", x: "-50%" }}
            transition={POP_SPRING}
          >
            <Command
              aria-modal="true"
              className="palette"
              loop
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  onOpenChange(false);
                  return;
                }
                // ⌘↵ reveals the selected bookmark in the wall instead of
                // opening it. preventDefault keeps cmdk's plain-Enter select
                // from also firing (it bails on defaultPrevented).
                if (
                  event.key === "Enter" &&
                  event.metaKey &&
                  onReveal !== undefined
                ) {
                  event.preventDefault();
                  const selected =
                    event.currentTarget.querySelector<HTMLElement>(
                      '[cmdk-item][aria-selected="true"]'
                    );
                  const selectedId = selected?.dataset.value;
                  const picked = entries.find(
                    (entry) => entry.id === selectedId
                  );
                  if (picked === undefined) {
                    return;
                  }
                  onOpenChange(false);
                  onReveal(picked);
                }
              }}
              role="dialog"
            >
              <Command.Input
                onValueChange={setRawTerm}
                placeholder="Search or run a command…"
              />
              <Command.List className="p-list max-h-96 overflow-auto">
                {/* Commands render first so the empty-query view isn't pushed
                  below the fold by a wall of bookmark hits. */}
                <Command.Group heading="Commands">
                  <Command.Item className="pcmd" onSelect={onCreateBookmark}>
                    <NewBookmarkGlyph />
                    <span>New bookmark</span>
                    <span className="pck">⌘ N</span>
                  </Command.Item>
                  <Command.Item className="pcmd" onSelect={onCreateCollection}>
                    <NewCollectionGlyph />
                    <span>New collection</span>
                    <span className="pck">⇧ ⌘ N</span>
                  </Command.Item>
                  <Command.Item className="pcmd" onSelect={onToggleView}>
                    <GridGlyph />
                    <span>Toggle grid / list</span>
                    <span className="pck">⌘ G</span>
                  </Command.Item>
                  <Command.Item className="pcmd" disabled onSelect={noopSelect}>
                    <ArchiveGlyph />
                    <span>Archive selection</span>
                    <span className="pck">⌘ ⌫</span>
                  </Command.Item>
                  <Command.Item className="pcmd" onSelect={onOpenSettings}>
                    <SettingsGlyph />
                    <span>Open settings</span>
                    <span className="pck">⌘ ,</span>
                  </Command.Item>
                </Command.Group>
                {entries.map((entry) => (
                  <Command.Item
                    className="p-row"
                    keywords={[entry.title, entry.url]}
                    key={entry.id}
                    onSelect={() => {
                      onOpenChange(false);
                      window.open(entry.url, "_blank", "noopener");
                    }}
                    value={entry.id}
                  >
                    <span
                      aria-hidden
                      className="size-[7px] shrink-0 self-center rounded-full"
                      style={{ backgroundColor: "var(--color-tone-root)" }}
                    />
                    <span className="p-t">{entry.title}</span>
                    <span className="p-u">{entry.url}</span>
                    {onReveal === undefined ? null : (
                      <span
                        aria-hidden
                        className="text-ink-3 ml-1 flex-none font-mono text-[10px] tracking-tight"
                      >
                        ⌘↵
                      </span>
                    )}
                  </Command.Item>
                ))}
              </Command.List>
            </Command>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
};

CommandPalette.displayName = "CommandPalette";
