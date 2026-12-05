// TagCloud: the sidebar's TAGS chips (design TagChip) — click filters the
// grid; hover reveals rename/delete. Selection/commits stay in App.
import { tags as tagQueries } from "@bookmark/schema/queries";
import { Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useQuery } from "../../evolu/store";
import { ContextMenuFrame } from "../../ui/context-menu";
import { TagContextMenu } from "../context-menu/tag-context-menu";
import { dataAttributeOf } from "../context-menu/target-of";
import {
  AccordionHeader,
  readAccordionOpenPref,
  writeAccordionOpenPref,
} from "../sidebar/section-label";

export interface TagRow {
  readonly count: number;
  readonly name: string;
  readonly tagId: string;
}

interface TagCloudProps {
  readonly activeTagId: string | null;
  readonly onDeleteTag: (tagId: string) => void;
  readonly onRenameTag: (tagId: string, name: string) => void;
  readonly onSelectTag: (tagId: string | null) => void;
  readonly rows: readonly TagRow[];
}

const TAGS_OPEN_PREF_KEY = "bookmark.sidebar.tagsOpen";

const rowClassOf = (active: boolean): string =>
  active
    ? "border-accent/30 bg-accent-soft text-accent font-semibold"
    : "border-transparent text-ink-2 hover:bg-ink/5 hover:text-ink font-medium";

export const TagCloud = ({
  activeTagId,
  onDeleteTag,
  onRenameTag,
  onSelectTag,
  rows,
}: TagCloudProps) => {
  const allNames = useQuery(tagQueries.allNames());
  const [open, setOpen] = useState(() =>
    readAccordionOpenPref(TAGS_OPEN_PREF_KEY)
  );
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null
  );
  const [draft, setDraft] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);

  useEffect(() => {
    if (activeTagId !== null || renamingId !== null) {
      setOpen(true);
    }
  }, [activeTagId, renamingId]);

  const toggleOpen = (): void => {
    setOpen((previous) => {
      const next = !previous;
      writeAccordionOpenPref(TAGS_OPEN_PREF_KEY, next);
      return next;
    });
  };

  // Trashed tags reserve their name too (plain unique index) — exclude only
  // the tag being renamed.
  const draftTaken =
    renamingId !== null &&
    allNames.some(
      (row) =>
        row.id !== renamingId &&
        (row.name ?? "").toLowerCase() === draft.trim().toLowerCase()
    );
  const draftInvalid = draft.trim() === "" || draftTaken;

  const commitRename = (): void => {
    if (renamingId === null || draftInvalid) {
      return;
    }
    onRenameTag(renamingId, draft.trim());
    setRenamingId(null);
  };

  return (
    <section aria-label="Tags">
      <AccordionHeader
        count={rows.length}
        onToggle={toggleOpen}
        open={open}
        title="Tags"
      />
      {open ? (
        <ContextMenuFrame<string>
          menu={(tagId) => (
            <TagContextMenu
              onRequestDelete={setConfirmingDeleteId}
              onStartRename={(id) => {
                const target = rows.find((row) => row.tagId === id);
                setDraft(target?.name ?? "");
                setRenamingId(id);
              }}
              tagId={tagId}
            />
          )}
          targetOf={(element) => dataAttributeOf(element, "data-tag-id")}
        >
          <div className="flex flex-col gap-0.5 pt-0.5 pb-2">
            {rows.map((row) => {
              if (renamingId === row.tagId) {
                return (
                  <form
                    className="px-1 py-0.5"
                    key={row.tagId}
                    onSubmit={(event) => {
                      event.preventDefault();
                      commitRename();
                    }}
                  >
                    <input
                      aria-describedby={
                        draftInvalid ? "tag-rename-hint" : undefined
                      }
                      aria-invalid={draftInvalid}
                      aria-label="Rename tag"
                      autoFocus
                      className={`text-ink bg-surface w-full rounded-[7px] border px-2 py-1 text-xs outline-none ${
                        draftInvalid ? "border-danger" : "border-line"
                      }`}
                      onBlur={commitRename}
                      onChange={(event) => {
                        setDraft(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          // This input owns the key: keep the sheet/palette handlers
                          // from also reacting to it.
                          event.preventDefault();
                          event.stopPropagation();
                          setRenamingId(null);
                        }
                      }}
                      placeholder="Tag name"
                      value={draft}
                    />
                    {draftInvalid ? (
                      <p
                        className="text-danger pt-1 text-[11px]"
                        id="tag-rename-hint"
                        role="alert"
                      >
                        {draftTaken
                          ? "That name is already in use."
                          : "Tag name can't be empty."}
                      </p>
                    ) : null}
                  </form>
                );
              }
              const active = activeTagId === row.tagId;
              if (confirmingDeleteId === row.tagId) {
                return (
                  <div
                    className="bg-surface-muted text-ink-2 flex h-[27px] items-center justify-between gap-1.5 rounded-[7px] px-2 text-[11px]"
                    key={row.tagId}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      Delete “{row.name}”?
                    </span>
                    <button
                      className="bg-danger rounded-full px-2 py-0.5 text-[10px] font-medium text-white hover:opacity-90"
                      onClick={() => {
                        setConfirmingDeleteId(null);
                        onDeleteTag(row.tagId);
                      }}
                      type="button"
                    >
                      Delete
                    </button>
                    <button
                      className="text-ink-faint hover:text-ink flex size-4 items-center justify-center rounded"
                      onClick={() => {
                        setConfirmingDeleteId(null);
                      }}
                      type="button"
                    >
                      ×
                    </button>
                  </div>
                );
              }
              return (
                <div
                  className="group/tc relative"
                  data-tag-id={row.tagId}
                  key={row.tagId}
                >
                  <button
                    className={`app-no-drag flex h-[27px] w-full items-center gap-2 rounded-[7px] border pr-2 pl-1.5 text-left text-[12px] transition-colors ${rowClassOf(active)}`}
                    onClick={() => {
                      onSelectTag(active ? null : row.tagId);
                    }}
                    type="button"
                  >
                    <span
                      aria-hidden
                      className={`flex size-4 shrink-0 items-center justify-center rounded-[5px] font-mono text-[10px] font-bold ${
                        active
                          ? "bg-accent text-on-accent"
                          : "bg-ink/7 text-ink-faint"
                      }`}
                    >
                      #
                    </span>
                    <span className="min-w-0 flex-1 truncate">{row.name}</span>
                    <span
                      className={`text-[11px] font-medium tabular-nums group-focus-within/tc:hidden group-hover/tc:hidden ${
                        active ? "text-accent" : "text-ink-faint"
                      }`}
                    >
                      {String(row.count)}
                    </span>
                  </button>
                  <span className="app-no-drag absolute inset-y-0 right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/tc:opacity-100 group-hover/tc:opacity-100">
                    <button
                      aria-label={`Rename tag ${row.name}`}
                      className="text-ink-faint hover:bg-ink/8 hover:text-ink flex size-5 items-center justify-center rounded-[5px]"
                      onClick={() => {
                        setDraft(row.name ?? "");
                        setRenamingId(row.tagId);
                      }}
                      type="button"
                    >
                      <Pencil className="size-3" strokeWidth={1.6} />
                    </button>
                    <button
                      aria-label={`Delete tag ${row.name}`}
                      className="text-ink-faint hover:bg-ink/8 hover:text-danger flex size-5 items-center justify-center rounded-[5px]"
                      onClick={() => {
                        setConfirmingDeleteId(row.tagId);
                      }}
                      type="button"
                    >
                      <X className="size-3" strokeWidth={1.8} />
                    </button>
                  </span>
                </div>
              );
            })}
            {rows.length === 0 ? (
              <p className="text-ink-faint px-2 py-1 text-[11px]">
                No tags yet — assign one from a bookmark's hover menu.
              </p>
            ) : null}
          </div>
        </ContextMenuFrame>
      ) : null}
    </section>
  );
};
