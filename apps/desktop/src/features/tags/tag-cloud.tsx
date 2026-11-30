// TagCloud: the sidebar's TAGS chips (design TagChip) — click filters the
// grid; hover reveals rename/delete. Selection/commits stay in App.
import { tags as tagQueries } from "@bookmark/schema/queries";
import { Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useQuery } from "../../evolu/store";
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

const chipClassOf = (active: boolean): string =>
  active
    ? "bg-accent text-on-accent shadow-card"
    : "bg-ink/6 text-ink-2 hover:bg-ink/10 hover:text-ink";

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

  if (renamingId !== null) {
    const commitRename = (): void => {
      if (draftInvalid) {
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
        <div className="px-1.5 pt-1 pb-2">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              commitRename();
            }}
          >
            <input
              aria-invalid={draftInvalid}
              aria-label="Rename tag"
              aria-describedby={draftInvalid ? "tag-rename-hint" : undefined}
              autoFocus
              className={`text-ink rounded-row bg-surface w-full border px-2 py-1 text-xs outline-none ${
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
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Tags">
      <AccordionHeader
        count={rows.length}
        onToggle={toggleOpen}
        open={open}
        title="Tags"
      />
      {open ? (
        <div className="flex flex-wrap gap-1.5 px-1.5 pt-1 pb-2">
          {rows.map((row) => {
            const active = activeTagId === row.tagId;
            if (confirmingDeleteId === row.tagId) {
              return (
                <span
                  className="bg-surface-muted text-ink-2 inline-flex items-center gap-1 rounded-full py-0.5 pr-0.5 pl-2 text-[10px]"
                  key={row.tagId}
                >
                  Delete “{row.name}”?
                  <button
                    className="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-400"
                    onClick={() => {
                      setConfirmingDeleteId(null);
                      onDeleteTag(row.tagId);
                    }}
                    type="button"
                  >
                    Delete
                  </button>
                  <button
                    className="text-ink-faint hover:text-ink px-1"
                    onClick={() => {
                      setConfirmingDeleteId(null);
                    }}
                    type="button"
                  >
                    ×
                  </button>
                </span>
              );
            }
            return (
              <span className="group/tc relative" key={row.tagId}>
                <button
                  className={`app-no-drag inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${chipClassOf(active)}`}
                  onClick={() => {
                    onSelectTag(active ? null : row.tagId);
                  }}
                  type="button"
                >
                  <span className="opacity-70">#</span>
                  <span>{row.name}</span>
                  <span
                    className={
                      active ? "text-on-accent/80" : "text-ink-faint opacity-80"
                    }
                  >
                    {String(row.count)}
                  </span>
                </button>
                <span className="app-no-drag absolute -top-1 -right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/tc:opacity-100 focus-within:opacity-100">
                  <button
                    aria-label={`Rename tag ${row.name}`}
                    className="bg-surface text-ink-faint hover:text-ink border-line rounded-full border p-0.5"
                    onClick={() => {
                      setDraft(row.name ?? "");
                      setRenamingId(row.tagId);
                    }}
                    type="button"
                  >
                    <Pencil className="size-2.5" strokeWidth={1.8} />
                  </button>
                  <button
                    aria-label={`Delete tag ${row.name}`}
                    className="bg-surface text-ink-faint border-line rounded-full border p-0.5 hover:text-red-500"
                    onClick={() => {
                      setConfirmingDeleteId(row.tagId);
                    }}
                    type="button"
                  >
                    <X className="size-2.5" />
                  </button>
                </span>
              </span>
            );
          })}
          {rows.length === 0 ? (
            <p className="text-ink-faint px-1 py-1 text-[11px]">
              No tags yet — assign one from a bookmark's hover menu.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};
