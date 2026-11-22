// TagCloud: the sidebar's TAGS chips (design TagChip) — click filters the
// grid; hover reveals rename/delete. Selection/commits stay in App.
import { tags as tagQueries } from "@bookmark/schema/queries";
import { useState } from "react";

import { useQuery } from "../../evolu/store";
import { SectionLabel } from "../sidebar/section-label";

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

const chipClassOf = (active: boolean): string =>
  active
    ? "bg-ink text-canvas shadow-float"
    : "bg-surface-muted text-ink-2 hover:bg-ink/10 hover:text-ink";

export const TagCloud = ({
  activeTagId,
  onDeleteTag,
  onRenameTag,
  onSelectTag,
  rows,
}: TagCloudProps) => {
  const allNames = useQuery(tagQueries.allNames());
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null
  );
  const [draft, setDraft] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);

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
        <SectionLabel>Tags</SectionLabel>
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
      <SectionLabel>Tags</SectionLabel>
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
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap ${chipClassOf(active)}`}
                onClick={() => {
                  onSelectTag(active ? null : row.tagId);
                }}
                type="button"
              >
                <span
                  className={`inline-block size-1.5 shrink-0 rounded-full ${
                    active ? "bg-canvas" : "bg-ink-3"
                  }`}
                />
                {row.name}
                <span className={active ? "text-canvas/60" : "text-ink-faint"}>
                  {String(row.count)}
                </span>
              </button>
              <span className="absolute -top-1 -right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/tc:opacity-100 focus-within:opacity-100">
                <button
                  aria-label={`Rename tag ${row.name}`}
                  className="bg-surface text-ink-faint hover:text-ink border-line rounded-full border p-0.5"
                  onClick={() => {
                    setDraft(row.name ?? "");
                    setRenamingId(row.tagId);
                  }}
                  type="button"
                >
                  <svg
                    aria-hidden
                    className="size-2.5"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <path d="m16.5 4.5 3 3M4 20l.9-3.6L15.6 5.7a1.5 1.5 0 0 1 2.12 0l.58.58a1.5 1.5 0 0 1 0 2.12L7.6 19.1 4 20Z" />
                  </svg>
                </button>
                <button
                  aria-label={`Delete tag ${row.name}`}
                  className="bg-surface text-ink-faint border-line rounded-full border p-0.5 hover:text-red-500"
                  onClick={() => {
                    setConfirmingDeleteId(row.tagId);
                  }}
                  type="button"
                >
                  <svg
                    aria-hidden
                    className="size-2.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                  >
                    <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
                  </svg>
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
    </section>
  );
};
