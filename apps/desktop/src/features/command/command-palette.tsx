// ⌘K palette — Spotlight Scoped layout: instant live filtering over bookmarks
// and commands with scope pills (All/Bookmarks/Favorites/Commands), collection
// & tag context badges, match highlights, keyboard legend footer, and clean
// focus/dismissal lifecycle. cmdk handles listbox navigation & selection only
// (shouldFilter={false}) so SQL/tag/collection order is never mutated.
import { Command } from "cmdk";
import {
  Archive,
  LayoutGrid,
  Plus,
  Search,
  Settings,
  SquarePlus,
  Star,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { POP_SPRING, SCRIM_FADE } from "../../ui/motion";
import { Favicon } from "../bookmarks/cards/favicon";
import {
  PALETTE_SCOPES,
  filterPalette,
  nextPaletteScope,
  splitMatchSpans,
} from "./palette-model";
import type {
  PaletteBookmarkInput,
  PaletteCommandSpec,
  PaletteEntry,
  PaletteScope,
} from "./palette-model";

interface CommandPaletteProps {
  /** Archives the current wall selection (⌘⌫ parity from the palette). */
  readonly archiveSelection?: () => void;
  /** Live library bookmarks passed from App (keeps search synchronous, zero Suspense). */
  readonly bookmarks: readonly PaletteBookmarkInput[];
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

const HighlightText = ({
  query,
  text,
}: {
  readonly query: string;
  readonly text: string;
}): ReactNode => {
  const spans = splitMatchSpans(text, query);
  return (
    <>
      {spans.map((span, index) =>
        span.match ? (
          <mark className="p-mark" key={`${String(index)}:${span.text}`}>
            {span.text}
          </mark>
        ) : (
          <span key={`${String(index)}:${span.text}`}>{span.text}</span>
        )
      )}
    </>
  );
};

const CommandIcon = ({ id }: { readonly id: string }): ReactNode => {
  if (id === "new-bookmark") {
    return <Plus strokeWidth={1.8} />;
  }
  if (id === "new-collection") {
    return <SquarePlus strokeWidth={1.8} />;
  }
  if (id === "toggle-view") {
    return <LayoutGrid strokeWidth={1.8} />;
  }
  if (id === "archive-selection") {
    return <Archive strokeWidth={1.8} />;
  }
  return <Settings strokeWidth={1.8} />;
};

const scopeCountOf = (
  counts: {
    readonly all: number;
    readonly bookmarks: number;
    readonly commands: number;
    readonly favorites: number;
  },
  scope: PaletteScope
): number => {
  if (scope === "bookmarks") {
    return counts.bookmarks;
  }
  if (scope === "favorites") {
    return counts.favorites;
  }
  if (scope === "commands") {
    return counts.commands;
  }
  return counts.all;
};

export const CommandPalette = ({
  archiveSelection,
  bookmarks,
  hasSelection,
  onCreateBookmark,
  onCreateCollection,
  onOpenChange,
  onOpenSettings,
  onReveal,
  onToggleView,
  open,
}: CommandPaletteProps) => {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<PaletteScope>("all");

  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoreFocusOnCloseRef = useRef(true);
  const wasOpenRef = useRef(false);

  // Lifecycle on open/close: capture opener focus, focus the search input on
  // open, reset transient search state on close, and restore focus only when
  // dismissed without running a navigation/focus-moving action.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      restoreFocusOnCloseRef.current = true;
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (!open && wasOpenRef.current) {
      setQuery("");
      setScope("all");
      if (restoreFocusOnCloseRef.current) {
        previousFocusRef.current?.focus();
      }
      previousFocusRef.current = null;
      restoreFocusOnCloseRef.current = true;
    }
    wasOpenRef.current = open;
  }, [open]);

  // Window-level Escape dismissal so Escape closes the palette even if focus
  // left the input (e.g., clicking a scope pill or backdrop edge).
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onOpenChange, open]);

  const closeAndRun = (action: () => void): void => {
    restoreFocusOnCloseRef.current = false;
    onOpenChange(false);
    action();
  };

  const commandSpecs = useMemo<readonly PaletteCommandSpec[]>(
    () => [
      {
        id: "new-bookmark",
        keywords: ["add", "create", "save", "url"],
        label: "New bookmark",
        shortcut: "⌘ N",
      },
      {
        id: "new-collection",
        keywords: ["add", "create", "folder"],
        label: "New collection",
        shortcut: "⇧ ⌘ N",
      },
      {
        id: "toggle-view",
        keywords: ["grid", "layout", "list", "view"],
        label: "Toggle grid / list",
        shortcut: "⌘ G",
      },
      {
        disabled: !hasSelection || archiveSelection === undefined,
        id: "archive-selection",
        keywords: ["delete", "remove", "trash"],
        label: "Archive selection",
        shortcut: "⌘ ⌫",
      },
      {
        id: "open-settings",
        keywords: ["preferences", "sync", "theme"],
        label: "Open settings",
        shortcut: "⌘ ,",
      },
    ],
    [archiveSelection, hasSelection]
  );

  const runCommand = (id: string): void => {
    if (id === "new-bookmark") {
      closeAndRun(onCreateBookmark);
      return;
    }
    if (id === "new-collection") {
      closeAndRun(onCreateCollection);
      return;
    }
    if (id === "toggle-view") {
      closeAndRun(onToggleView);
      return;
    }
    if (id === "archive-selection") {
      if (hasSelection && archiveSelection !== undefined) {
        closeAndRun(archiveSelection);
      }
      return;
    }
    if (id === "open-settings") {
      closeAndRun(onOpenSettings);
    }
  };

  const filtered = useMemo(
    () =>
      filterPalette({
        bookmarks,
        commands: commandSpecs,
        query,
        scope,
      }),
    [bookmarks, commandSpecs, query, scope]
  );

  const totalShown = filtered.bookmarks.length + filtered.commands.length;
  const trimmedQuery = query.trim();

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
              aria-label="Search bookmarks and commands"
              aria-modal="true"
              className="palette"
              loop
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) {
                  return;
                }
                if (event.key === "Tab") {
                  event.preventDefault();
                  const step = event.shiftKey ? -1 : 1;
                  setScope((current) => nextPaletteScope(current, step));
                  return;
                }
                // ⌘↵ reveals the selected bookmark in the wall instead of
                // opening it. preventDefault keeps cmdk's plain-Enter select
                // from also firing (it bails on defaultPrevented).
                if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  onReveal !== undefined
                ) {
                  event.preventDefault();
                  const selected =
                    event.currentTarget.querySelector<HTMLElement>(
                      '[cmdk-item][aria-selected="true"]'
                    );
                  const bookmarkId = selected?.dataset.bookmarkId;
                  if (bookmarkId === undefined) {
                    return;
                  }
                  const picked = filtered.bookmarks.find(
                    (entry) => entry.id === bookmarkId
                  );
                  if (picked === undefined) {
                    return;
                  }
                  closeAndRun(() => {
                    onReveal(picked);
                  });
                }
              }}
              role="dialog"
              shouldFilter={false}
            >
              <div className="p-input-wrap">
                <Search
                  aria-hidden
                  className="p-input-icon"
                  strokeWidth={1.8}
                />
                <Command.Input
                  autoFocus
                  onValueChange={setQuery}
                  placeholder="Search bookmarks, #tags, or commands…"
                  ref={inputRef}
                  value={query}
                />
                {query === "" ? null : (
                  <button
                    aria-label="Clear search"
                    className="p-clear"
                    onClick={() => {
                      setQuery("");
                      inputRef.current?.focus();
                    }}
                    type="button"
                  >
                    <X className="size-3" strokeWidth={2} />
                  </button>
                )}
                <kbd className="p-kbd">Esc</kbd>
              </div>

              <div aria-label="Search scope" className="p-scopes" role="group">
                {PALETTE_SCOPES.map((option) => {
                  const active = scope === option.id;
                  const count = scopeCountOf(filtered.counts, option.id);
                  return (
                    <button
                      aria-pressed={active}
                      className="p-scope"
                      key={option.id}
                      onClick={() => {
                        setScope(option.id);
                        inputRef.current?.focus();
                      }}
                      type="button"
                    >
                      <span>{option.label}</span>
                      <span className="p-scope-count">{count}</span>
                    </button>
                  );
                })}
              </div>

              <Command.List className="p-list max-h-96 overflow-auto">
                {totalShown === 0 ? (
                  <div className="p-empty" role="status">
                    <p>
                      {trimmedQuery === ""
                        ? "No items in this scope."
                        : `No bookmarks or commands match “${trimmedQuery}”.`}
                    </p>
                    {trimmedQuery === "" ||
                    trimmedQuery.startsWith("#") ? null : (
                      <button
                        className="p-empty-cta"
                        onClick={() => {
                          closeAndRun(onCreateBookmark);
                        }}
                        type="button"
                      >
                        <Plus className="size-3.5" strokeWidth={1.9} />
                        <span>New bookmark</span>
                      </button>
                    )}
                  </div>
                ) : null}

                {filtered.bookmarks.length > 0 ? (
                  <Command.Group
                    heading={
                      <span className="p-group-head">
                        <span>
                          {trimmedQuery === ""
                            ? "Recent bookmarks"
                            : "Bookmarks"}
                        </span>
                        <span>{filtered.totalBookmarkMatches}</span>
                      </span>
                    }
                  >
                    {filtered.bookmarks.map((entry) => (
                      <Command.Item
                        className="p-row"
                        data-bookmark-id={entry.id}
                        key={entry.id}
                        onSelect={() => {
                          closeAndRun(() => {
                            if (entry.url !== "") {
                              window.open(entry.url, "_blank", "noopener");
                            }
                          });
                        }}
                        value={`bm:${entry.id}`}
                      >
                        <Favicon
                          className="size-4 shrink-0 self-center"
                          host={entry.host}
                          pageUrl={entry.url}
                          title={entry.title}
                        />
                        <div className="p-row-main">
                          <div className="p-row-title-line">
                            <span className="p-t">
                              <HighlightText
                                query={query}
                                text={
                                  entry.title === "" ? entry.host : entry.title
                                }
                              />
                            </span>
                            {entry.favorite ? (
                              <Star
                                aria-label="Favorite"
                                className="text-warn size-3 shrink-0 fill-current"
                                strokeWidth={1.8}
                              />
                            ) : null}
                          </div>
                          <div className="p-row-meta">
                            <span className="p-u">
                              <HighlightText query={query} text={entry.host} />
                            </span>
                            {entry.collectionName === null ? null : (
                              <span className="p-badge">
                                <HighlightText
                                  query={query}
                                  text={entry.collectionName}
                                />
                              </span>
                            )}
                            {entry.tags.slice(0, 2).map((tag) => (
                              <span className="p-badge p-badge-tag" key={tag}>
                                #<HighlightText query={query} text={tag} />
                              </span>
                            ))}
                          </div>
                        </div>
                        <div aria-hidden className="p-row-keys">
                          <kbd className="p-kbd">↵</kbd>
                          {onReveal === undefined ? null : (
                            <kbd className="p-kbd">⌘↵</kbd>
                          )}
                        </div>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}

                {filtered.commands.length > 0 ? (
                  <Command.Group
                    heading={
                      <span className="p-group-head">
                        <span>Commands</span>
                        <span>{filtered.commands.length}</span>
                      </span>
                    }
                  >
                    {filtered.commands.map((command) => (
                      <Command.Item
                        className="pcmd"
                        disabled={command.disabled}
                        key={command.id}
                        onSelect={() => {
                          runCommand(command.id);
                        }}
                        value={`cmd:${command.id}`}
                      >
                        <CommandIcon id={command.id} />
                        <span>
                          <HighlightText query={query} text={command.label} />
                        </span>
                        <span className="pck">{command.shortcut}</span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}
              </Command.List>

              <div className="p-footer">
                <div className="p-footer-hints">
                  <span className="p-hint">
                    <kbd className="p-kbd">↵</kbd> Open
                  </span>
                  {onReveal === undefined ? null : (
                    <span className="p-hint">
                      <kbd className="p-kbd">⌘↵</kbd> Reveal &amp; edit
                    </span>
                  )}
                  <span className="p-hint">
                    <kbd className="p-kbd">Tab</kbd> Next scope
                  </span>
                </div>
                <span>
                  {totalShown} {totalShown === 1 ? "result" : "results"}
                </span>
              </div>
            </Command>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
};

CommandPalette.displayName = "CommandPalette";
