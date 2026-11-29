// ⌘K palette — results (PaletteRow) + Commands section (PaletteCmd) over the
// dimmed wall, per the approved Command-palette frame. cmdk drives filtering +
// keyboard selection (data-selected drives the row styles in index.css).
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { Command } from "cmdk";
import { Archive, LayoutGrid, Plus, Settings, SquarePlus } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useQuery } from "../../evolu/store";
import { displayDomain } from "../../lib/site-detect";
import { POP_SPRING, SCRIM_FADE } from "../../ui/motion";
import { Favicon } from "../bookmarks/cards/favicon";

export interface PaletteEntry {
  id: string;
  title: string;
  url: string;
}

interface CommandPaletteProps {
  /** Archives the current wall selection (⌘⌫ parity from the palette). */
  readonly archiveSelection?: () => void;
  /** Whether a selection exists — gates the archive command's enabled state. */
  readonly hasSelection: boolean;
  readonly onCreateBookmark: () => void;
  readonly onCreateCollection: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenSettings: () => void;
  /** ⌘↵ on a result row — reveal in the wall; affordance hidden when absent. */
  readonly onReveal?: (entry: PaletteEntry) => void;
  readonly onToggleView: () => void;
  readonly open: boolean;
}

export const CommandPalette = ({
  archiveSelection,
  hasSelection,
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
                    <Plus strokeWidth={1.8} />
                    <span>New bookmark</span>
                    <span className="pck">⌘ N</span>
                  </Command.Item>
                  <Command.Item className="pcmd" onSelect={onCreateCollection}>
                    <SquarePlus strokeWidth={1.8} />
                    <span>New collection</span>
                    <span className="pck">⇧ ⌘ N</span>
                  </Command.Item>
                  <Command.Item className="pcmd" onSelect={onToggleView}>
                    <LayoutGrid strokeWidth={1.8} />
                    <span>Toggle grid / list</span>
                    <span className="pck">⌘ G</span>
                  </Command.Item>
                  <Command.Item
                    className="pcmd"
                    disabled={!hasSelection || archiveSelection === undefined}
                    onSelect={() => {
                      onOpenChange(false);
                      archiveSelection?.();
                    }}
                  >
                    <Archive strokeWidth={1.8} />
                    <span>Archive selection</span>
                    <span className="pck">⌘ ⌫</span>
                  </Command.Item>
                  <Command.Item className="pcmd" onSelect={onOpenSettings}>
                    <Settings strokeWidth={1.8} />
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
                    <Favicon
                      className="size-3.5 shrink-0 self-center"
                      host={displayDomain(entry.url)}
                      pageUrl={entry.url}
                      title={entry.title}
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
