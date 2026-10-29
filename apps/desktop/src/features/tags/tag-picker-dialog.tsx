// Tag picker modal for one bookmark: toggles existing tags, creates new ones
// (tagCreated + nodeTagged in one atomic commit). Toggling off keeps the join
// row soft-deleted; toggling on reuses its id so onConflict("id","replace")
// resurrects the row instead of duplicating the pair. Clones the add-bookmark
// dialog skeleton (centered panel, backdrop click-to-close).
import { newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import { tags as tagQueries } from "@bookmark/schema/queries";
import { useEffect, useState } from "react";

import { useAppStore } from "../../livestore/store";

interface TagPickerDialogProps {
  readonly nodeId: string | null;
  readonly onClose: () => void;
  readonly open: boolean;
}

export const TagPickerDialog = ({
  nodeId,
  onClose,
  open,
}: TagPickerDialogProps) => {
  const store = useAppStore();
  const allNames = store.useQuery(tagQueries.allNames());
  const nodeTagRows = store.useQuery(tagQueries.forNode(nodeId ?? ""));
  const tagRows = store.useQuery(tagQueries.listWithCounts());
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    if (open) {
      setNewName("");
      setError(null);
    }
  }, [open]);

  if (!open || nodeId === null) {
    return null;
  }

  type NodeTagRow = (typeof nodeTagRows)[number];

  // Active rows for the toggle state; anyByTagId prefers the active row,
  // else the most recently removed one — its id is the resurrection id.
  const activeByTagId = new Map<string, NodeTagRow>();
  const anyByTagId = new Map<string, NodeTagRow>();
  for (const row of nodeTagRows) {
    if (row.removedAt === null) {
      activeByTagId.set(row.tagId, row);
      anyByTagId.set(row.tagId, row);
    }
  }
  for (const row of nodeTagRows) {
    if (row.removedAt === null) {
      continue;
    }
    const current = anyByTagId.get(row.tagId);
    if (
      current === undefined ||
      (current.removedAt !== null && row.removedAt > current.removedAt)
    ) {
      anyByTagId.set(row.tagId, row);
    }
  }

  const toggleTag = (tagId: string): void => {
    const active = activeByTagId.get(tagId);
    const happenedAt = new Date();
    if (active !== undefined) {
      store.commit(
        events.nodeUntagged({
          bookmarkTagsId: active.bookmarkTagsId,
          happenedAt,
        })
      );
      return;
    }
    store.commit(
      events.nodeTagged({
        // Reusing the removed row's id resets removedAt; a fresh id would
        // duplicate the (nodeId, tagId) pair.
        bookmarkTagsId: anyByTagId.get(tagId)?.bookmarkTagsId ?? newId("bt"),
        happenedAt,
        nodeId,
        tagId,
      })
    );
  };

  const createAndAssign = (): void => {
    const trimmed = newName.trim();
    if (trimmed === "") {
      return;
    }
    const lowered = trimmed.toLowerCase();
    const clash = allNames.find((row) => row.name.toLowerCase() === lowered);
    if (clash !== undefined) {
      setError(
        clash.deletedAt === null
          ? "Tag already exists"
          : "Name is reserved by a deleted tag"
      );
      return;
    }
    const tagId = newId("tag");
    const happenedAt = new Date();
    store.commit(
      events.tagCreated({ happenedAt, name: trimmed, tagId }),
      events.nodeTagged({
        bookmarkTagsId: newId("bt"),
        happenedAt,
        nodeId,
        tagId,
      })
    );
    setNewName("");
    setError(null);
  };

  return (
    <div className="app-no-drag fixed inset-0 z-50">
      <div
        aria-hidden
        className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="border-line bg-surface shadow-float absolute top-[18%] left-1/2 w-[min(440px,90vw)] -translate-x-1/2 rounded-2xl border p-5">
        <h2 className="text-ink text-sm font-semibold">Edit tags</h2>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {tagRows.map((row) => {
            const active = activeByTagId.has(row.tagId);
            return (
              <button
                aria-pressed={active}
                className={`rounded-full px-2.5 py-1 text-xs ${
                  active
                    ? "bg-teal-500/15 font-medium text-teal-700 dark:text-teal-300"
                    : "bg-surface-muted text-ink-soft hover:bg-surface-muted"
                }`}
                key={row.tagId}
                onClick={() => {
                  toggleTag(row.tagId);
                }}
                type="button"
              >
                #{row.name}
              </button>
            );
          })}
          {tagRows.length === 0 ? (
            <p className="text-ink-faint text-xs">
              No tags yet — create the first one below.
            </p>
          ) : null}
        </div>
        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            createAndAssign();
          }}
        >
          <input
            autoFocus
            className={`bg-canvas text-ink placeholder-ink-faint flex-1 rounded-xl border px-3 py-2 text-sm outline-none focus:border-neutral-400 ${
              error === null ? "border-line" : "border-red-500"
            }`}
            onChange={(event) => {
              setNewName(event.target.value);
              setError(null);
            }}
            placeholder="New tag name"
            value={newName}
          />
          <button
            className="rounded-xl bg-neutral-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-40 dark:bg-white dark:text-neutral-900"
            disabled={newName.trim() === ""}
            type="submit"
          >
            Add
          </button>
        </form>
        {error === null ? null : (
          <p className="mt-2 text-xs text-red-500" role="alert">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end">
          <button
            className="text-ink-soft hover:bg-surface-muted rounded-xl px-3 py-1.5 text-sm"
            onClick={onClose}
            type="button"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
