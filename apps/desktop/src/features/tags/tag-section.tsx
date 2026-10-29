// Sidebar tag browser: rows with live usage counts, click toggles the grid's
// tag filter, hover pencil/trash reveal inline rename and delete-confirm.
// Selection/commits happen in App (mirrors BookmarkGrid committing while
// FolderTree stays pure); this component only owns the inline-editor state
// and the allNames lookup used for rename validation.
import { tags as tagQueries } from "@bookmark/schema/queries";
import { useState } from "react";

import { useAppStore } from "../../livestore/store";

export interface TagRow {
  readonly count: number;
  readonly name: string;
  readonly tagId: string;
}

interface TagSectionProps {
  readonly activeTagId: string | null;
  readonly onDeleteTag: (tagId: string) => void;
  readonly onRenameTag: (tagId: string, name: string) => void;
  readonly onSelectTag: (tagId: string | null) => void;
  readonly rows: readonly TagRow[];
}

const TagGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="M3.7 10.7V5.2a1.5 1.5 0 0 1 1.5-1.5h5.5a2 2 0 0 1 1.42.59l7.79 7.79a2 2 0 0 1 0 2.83l-5.6 5.6a2 2 0 0 1-2.83 0l-7.79-7.79a2 2 0 0 1-.59-1.42Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="8.3" cy="8.3" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);

const PencilGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="m16.5 4.5 3 3M4 20l.9-3.6L15.6 5.7a1.5 1.5 0 0 1 2.12 0l.58.58a1.5 1.5 0 0 1 0 2.12L7.6 19.1 4 20Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const TrashGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path
      d="M6 7.5h12M9.5 7.5V6a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 6v1.5m-7 0 .6 10a1.5 1.5 0 0 0 1.5 1.4h4.8a1.5 1.5 0 0 0 1.5-1.4l.6-10"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const TagSection = ({
  activeTagId,
  onDeleteTag,
  onRenameTag,
  onSelectTag,
  rows,
}: TagSectionProps) => {
  const store = useAppStore();
  const allNames = store.useQuery(tagQueries.allNames());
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
        row.name.toLowerCase() === draft.trim().toLowerCase()
    );
  const draftInvalid = draft.trim() === "" || draftTaken;

  const startRename = (tagId: string, name: string): void => {
    setConfirmingDeleteId(null);
    setDraft(name);
    setRenamingId(tagId);
  };

  const commitRename = (): void => {
    if (renamingId === null || draftInvalid) {
      return;
    }
    onRenameTag(renamingId, draft.trim());
    setRenamingId(null);
  };

  return (
    <section aria-label="Tags" className="mt-4">
      <p className="text-ink-faint px-2 pb-1 text-[11px] font-semibold tracking-wide uppercase">
        Tags
      </p>
      <div className="flex flex-col gap-0.5">
        {rows.map((row) => {
          const active = activeTagId === row.tagId;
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
                  aria-label={`Rename tag ${row.name}`}
                  autoFocus
                  className={`text-ink w-full rounded-lg border px-2 py-1 text-sm outline-none ${
                    draftInvalid
                      ? "border-red-500"
                      : "border-line focus:border-neutral-400"
                  }`}
                  onChange={(event) => {
                    setDraft(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setRenamingId(null);
                    }
                  }}
                  value={draft}
                />
              </form>
            );
          }
          if (confirmingDeleteId === row.tagId) {
            return (
              <div
                className="bg-surface-muted/60 flex items-center gap-1 rounded-lg py-1 pr-1.5 pl-2"
                key={row.tagId}
              >
                <span className="text-ink-soft min-w-0 flex-1 truncate text-[11px]">
                  Delete “{row.name}”?
                </span>
                <button
                  className="rounded-md bg-red-500/90 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-500"
                  onClick={() => {
                    setConfirmingDeleteId(null);
                    onDeleteTag(row.tagId);
                  }}
                  type="button"
                >
                  Delete
                </button>
                <button
                  className="text-ink-soft hover:bg-surface-muted rounded-md px-1 py-0.5 text-[10px]"
                  onClick={() => {
                    setConfirmingDeleteId(null);
                  }}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            );
          }
          return (
            <div className="group relative" key={row.tagId}>
              <button
                className={`app-no-drag flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 pl-2 text-left text-sm group-hover:pr-12 ${
                  active
                    ? "bg-surface-muted text-ink font-medium"
                    : "text-ink-soft hover:bg-surface-muted/60"
                }`}
                onClick={() => {
                  onSelectTag(active ? null : row.tagId);
                }}
                type="button"
              >
                <TagGlyph className="size-3.5 shrink-0 opacity-70" />
                <span className="min-w-0 truncate">{row.name}</span>
                <span className="text-ink-faint ml-auto text-[10px] tabular-nums group-hover:hidden">
                  {row.count}
                </span>
              </button>
              <span className="absolute inset-y-0 right-1 hidden items-center gap-0.5 group-hover:flex">
                <button
                  aria-label={`Rename tag ${row.name}`}
                  className="text-ink-faint hover:text-ink rounded-md p-1"
                  onClick={() => {
                    startRename(row.tagId, row.name);
                  }}
                  type="button"
                >
                  <PencilGlyph className="size-3" />
                </button>
                <button
                  aria-label={`Delete tag ${row.name}`}
                  className="text-ink-faint rounded-md p-1 hover:text-red-500"
                  onClick={() => {
                    setConfirmingDeleteId(row.tagId);
                  }}
                  type="button"
                >
                  <TrashGlyph className="size-3" />
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {rows.length === 0 ? (
        <p className="text-ink-faint px-2 py-1 text-[11px]">
          No tags yet — assign one from a bookmark's hover menu.
        </p>
      ) : null}
    </section>
  );
};
