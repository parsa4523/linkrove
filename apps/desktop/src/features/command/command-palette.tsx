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
import { tv } from "tailwind-variants";

import { formatShortcut } from "../../lib/platform";
import { POP_SPRING, SCRIM_FADE } from "../../ui/motion";
import { Favicon } from "../bookmarks/cards/favicon";
import { isValidUrl } from "../bookmarks/sheet/commits";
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

const paletteVariants = tv({
  defaultVariants: {
    tagBadge: false,
  },
  slots: {
    badge:
      "bg-sunk text-ink-2 flex-none rounded-full px-1.5 py-0.25 font-sans text-xs leading-tight font-medium whitespace-nowrap",
    clear:
      "bg-sunk text-ink-2 hover:text-ink inline-flex size-5 flex-none cursor-pointer items-center justify-center rounded-full",
    cmdRow:
      "text-ink-2 hover:bg-ink/5 data-[selected=true]:bg-sunk data-[selected=true]:text-ink data-[selected=true]:ring-line flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 font-sans text-sm leading-tight data-[disabled=true]:cursor-default data-[disabled=true]:opacity-40 data-[selected=true]:ring-1 data-[selected=true]:ring-inset [&>svg]:size-3.5 [&>svg]:flex-none [&>svg]:self-center",
    cmdShortcut: "text-ink-3 ml-auto flex-none font-sans text-xs leading-tight",
    empty:
      "text-ink-3 flex flex-col items-center gap-2 px-3.5 py-6 text-center font-sans text-sm leading-snug",
    emptyCta:
      "border-line bg-sunk text-ink hover:border-accent inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 font-sans text-xs leading-tight font-medium",
    footer:
      "border-line bg-sunk/50 text-ink-3 flex items-center justify-between gap-2.5 border-t px-3.5 py-2 font-sans text-xs leading-tight",
    footerHints: "flex flex-wrap items-center gap-3",
    groupHead: "flex items-center justify-between",
    hint: "inline-flex items-center gap-1.25",
    input:
      "text-ink placeholder:text-ink-3 min-w-0 flex-1 border-0 bg-transparent py-0.5 font-sans text-sm leading-snug focus-visible:outline-none",
    inputIcon: "text-ink-3 size-3.75 flex-none",
    inputWrap:
      "border-line focus-within:shadow-underline flex items-center gap-2.5 border-b px-3.5 py-3",
    kbd: "border-line bg-sunk text-ink-3 inline-flex flex-none items-center justify-center rounded-md border px-1.5 py-0.5 font-mono text-xs leading-tight font-medium whitespace-nowrap",
    list: "[&_[cmdk-group]+[cmdk-group]_[cmdk-group-heading]]:border-line [&_[cmdk-group-heading]]:text-ink-3 [&_[cmdk-group-heading]]:tracking-label max-h-96 overflow-auto p-1.5 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:font-sans [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:leading-none [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group]+[cmdk-group]_[cmdk-group-heading]]:mt-1 [&_[cmdk-group]+[cmdk-group]_[cmdk-group-heading]]:border-t [&_[cmdk-group]+[cmdk-group]_[cmdk-group-heading]]:pt-2.5",
    mark: "bg-accent-soft text-accent-deep rounded-xs px-0.5",
    root: "border-line bg-surface shadow-palette w-155 max-w-11/12 overflow-hidden rounded-lg border",
    row: "group text-ink hover:bg-ink/5 data-[selected=true]:bg-sunk data-[selected=true]:ring-line flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 font-sans text-sm leading-tight data-[selected=true]:ring-1 data-[selected=true]:ring-inset",
    rowKeys:
      "flex flex-none items-center gap-1 opacity-0 transition-opacity duration-100 ease-out group-data-[selected=true]:opacity-100",
    rowMain: "flex min-w-0 flex-1 flex-col gap-0.5",
    rowMeta: "flex min-w-0 items-center gap-1.5",
    rowTitle: "truncate font-medium",
    rowTitleLine: "flex min-w-0 items-center gap-1.5",
    rowUrl:
      "text-ink-3 group-data-[selected=true]:text-ink-2 truncate font-sans text-xs leading-tight",
    scope:
      "text-ink-2 hover:bg-ink/6 hover:text-ink aria-pressed:bg-accent aria-pressed:text-on-accent inline-flex cursor-pointer items-center gap-1.25 rounded-full border border-transparent px-2.5 py-1 font-sans text-xs leading-tight font-medium whitespace-nowrap",
    scopeCount: "text-xs opacity-85",
    scopes:
      "border-line flex items-center gap-1.5 overflow-x-auto border-b px-3.5 py-2",
  },
  variants: {
    tagBadge: {
      false: {},
      true: {
        badge: "bg-accent-soft text-accent",
      },
    },
  },
});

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
  const markClass = paletteVariants().mark();
  return (
    <>
      {spans.map((span, index) =>
        span.match ? (
          <mark className={markClass} key={`${String(index)}:${span.text}`}>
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

const EMPTY_FILTERED = {
  bookmarks: [],
  commands: [],
  counts: { all: 0, bookmarks: 0, commands: 0, favorites: 0 },
  totalBookmarkMatches: 0,
} as const;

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
        shortcut: formatShortcut("N", { spaced: true }),
      },
      {
        id: "new-collection",
        keywords: ["add", "create", "folder"],
        label: "New collection",
        shortcut: formatShortcut("N", { shift: true, spaced: true }),
      },
      {
        id: "toggle-view",
        keywords: ["grid", "layout", "list", "view"],
        label: "Toggle grid / list",
        shortcut: formatShortcut("G", { spaced: true }),
      },
      {
        disabled: !hasSelection || archiveSelection === undefined,
        id: "archive-selection",
        keywords: ["delete", "remove", "trash"],
        label: "Archive selection",
        shortcut: formatShortcut("⌫", { spaced: true }),
      },
      {
        id: "open-settings",
        keywords: ["preferences", "sync", "theme"],
        label: "Open settings",
        shortcut: formatShortcut(",", { spaced: true }),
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
      open
        ? filterPalette({
            bookmarks,
            commands: commandSpecs,
            query,
            scope,
          })
        : EMPTY_FILTERED,
    [bookmarks, commandSpecs, open, query, scope]
  );

  const totalShown = filtered.bookmarks.length + filtered.commands.length;
  const trimmedQuery = query.trim();

  const styles = paletteVariants();

  return (
    <AnimatePresence>
      {open ? (
        <div className="app-no-drag fixed inset-0 z-50">
          <motion.div
            animate={{ opacity: 1 }}
            aria-hidden
            className="absolute inset-0 bg-black/25 backdrop-blur-xs"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            onClick={() => onOpenChange(false)}
            transition={SCRIM_FADE}
          />
          {/* x: "-50%" lives in style so motion composes the centering into its
            transform; a translateX() class would be clobbered by motion. */}
          <motion.div
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="absolute top-24 left-1/2"
            exit={{ opacity: 0, scale: 0.96, y: -6 }}
            initial={{ opacity: 0, scale: 0.96, y: -6 }}
            style={{ transformOrigin: "top center", x: "-50%" }}
            transition={POP_SPRING}
          >
            <Command
              aria-label="Search bookmarks and commands"
              aria-modal="true"
              className={styles.root()}
              data-slot="command-palette"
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
              <div className={styles.inputWrap()}>
                <Search
                  aria-hidden
                  className={styles.inputIcon()}
                  strokeWidth={1.8}
                />
                <Command.Input
                  autoFocus
                  className={styles.input()}
                  onValueChange={setQuery}
                  placeholder="Search bookmarks, #tags, or commands…"
                  ref={inputRef}
                  value={query}
                />
                {query === "" ? null : (
                  <button
                    aria-label="Clear search"
                    className={styles.clear()}
                    onClick={() => {
                      setQuery("");
                      inputRef.current?.focus();
                    }}
                    type="button"
                  >
                    <X className="size-3" strokeWidth={2} />
                  </button>
                )}
                <kbd className={styles.kbd()}>Esc</kbd>
              </div>

              <div
                aria-label="Search scope"
                className={styles.scopes()}
                role="group"
              >
                {PALETTE_SCOPES.map((option) => {
                  const active = scope === option.id;
                  const count = scopeCountOf(filtered.counts, option.id);
                  return (
                    <button
                      aria-pressed={active}
                      className={styles.scope()}
                      key={option.id}
                      onClick={() => {
                        setScope(option.id);
                        inputRef.current?.focus();
                      }}
                      type="button"
                    >
                      <span>{option.label}</span>
                      <span className={styles.scopeCount()}>{count}</span>
                    </button>
                  );
                })}
              </div>

              <Command.List className={styles.list()}>
                {totalShown === 0 ? (
                  <div className={styles.empty()} role="status">
                    <p>
                      {trimmedQuery === ""
                        ? "No items in this scope."
                        : `No bookmarks or commands match “${trimmedQuery}”.`}
                    </p>
                    {trimmedQuery === "" ||
                    trimmedQuery.startsWith("#") ? null : (
                      <button
                        className={styles.emptyCta()}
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
                      <span className={styles.groupHead()}>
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
                        className={styles.row()}
                        data-bookmark-id={entry.id}
                        key={entry.id}
                        onSelect={() => {
                          closeAndRun(() => {
                            if (isValidUrl(entry.url)) {
                              window.open(
                                entry.url,
                                "_blank",
                                "noopener,noreferrer"
                              );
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
                        <div className={styles.rowMain()}>
                          <div className={styles.rowTitleLine()}>
                            <span className={styles.rowTitle()}>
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
                          <div className={styles.rowMeta()}>
                            <span className={styles.rowUrl()}>
                              <HighlightText query={query} text={entry.host} />
                            </span>
                            {entry.collectionName === null ? null : (
                              <span className={styles.badge()}>
                                <HighlightText
                                  query={query}
                                  text={entry.collectionName}
                                />
                              </span>
                            )}
                            {entry.tags.slice(0, 2).map((tag) => (
                              <span
                                className={styles.badge({ tagBadge: true })}
                                key={tag}
                              >
                                #<HighlightText query={query} text={tag} />
                              </span>
                            ))}
                          </div>
                        </div>
                        <div aria-hidden className={styles.rowKeys()}>
                          <kbd className={styles.kbd()}>↵</kbd>
                          {onReveal === undefined ? null : (
                            <kbd className={styles.kbd()}>
                              {formatShortcut("↵")}
                            </kbd>
                          )}
                        </div>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}

                {filtered.commands.length > 0 ? (
                  <Command.Group
                    heading={
                      <span className={styles.groupHead()}>
                        <span>Commands</span>
                        <span>{filtered.commands.length}</span>
                      </span>
                    }
                  >
                    {filtered.commands.map((command) => (
                      <Command.Item
                        className={styles.cmdRow()}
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
                        <span className={styles.cmdShortcut()}>
                          {command.shortcut}
                        </span>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}
              </Command.List>

              <div className={styles.footer()}>
                <div className={styles.footerHints()}>
                  <span className={styles.hint()}>
                    <kbd className={styles.kbd()}>↵</kbd> Open
                  </span>
                  {onReveal === undefined ? null : (
                    <span className={styles.hint()}>
                      <kbd className={styles.kbd()}>{formatShortcut("↵")}</kbd>{" "}
                      Reveal &amp; edit
                    </span>
                  )}
                  <span className={styles.hint()}>
                    <kbd className={styles.kbd()}>Tab</kbd> Next scope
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
