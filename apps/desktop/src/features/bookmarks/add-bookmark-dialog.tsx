// Add-bookmark modal: replaces the old inline form. Commits the same
// nodeUpserted event (fractional orderKey appended to the current collection) and
// closes; opened from the floating + FAB / dock add slot.
import { newId } from "@bookmark/schema/ids";
import { events } from "@bookmark/schema/livestore/events";
import { appendOrderKey } from "@bookmark/schema/order";
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { useEffect, useState } from "react";

import { useAppStore } from "../../livestore/store";
import { ModalOverlay } from "../../ui/modal-overlay";

interface AddBookmarkDialogProps {
  readonly currentCollectionId: string | null;
  readonly onClose: () => void;
  readonly open: boolean;
}

export const AddBookmarkDialog = ({
  currentCollectionId,
  onClose,
  open,
}: AddBookmarkDialogProps) => {
  const store = useAppStore();
  const rows = store.useQuery(
    bookmarkQueries.inCollection(currentCollectionId)
  );
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (open) {
      setTitle("");
      setUrl("");
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const addBookmark = (): void => {
    const trimmedTitle = title.trim();
    const trimmedUrl = url.trim();
    if (trimmedTitle === "" || trimmedUrl === "") {
      return;
    }
    store.commit(
      events.nodeUpserted({
        externalId: null,
        happenedAt: new Date(),
        kind: "bookmark",
        nodeId: newId("n"),
        orderKey: appendOrderKey(rows.map((row) => row.orderKey)),
        originClientId: store.clientId,
        parentId: currentCollectionId,
        sourceBrowser: null,
        sourceProfile: null,
        title: trimmedTitle,
        url: trimmedUrl,
      })
    );
    onClose();
  };

  return (
    <ModalOverlay onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          addBookmark();
        }}
      >
        <h2 className="text-ink text-sm font-semibold">Add bookmark</h2>
        <div className="mt-4 flex flex-col gap-3">
          <input
            autoFocus
            className="border-line bg-canvas text-ink placeholder-ink-faint rounded-xl border px-3 py-2 text-sm outline-none focus:border-neutral-400"
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Title"
            value={title}
          />
          <input
            className="border-line bg-canvas text-ink placeholder-ink-faint rounded-xl border px-3 py-2 text-sm outline-none focus:border-neutral-400"
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com"
            value={url}
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            className="text-ink-soft hover:bg-surface-muted rounded-xl px-3 py-1.5 text-sm"
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className="rounded-xl bg-neutral-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-40"
            disabled={title.trim() === "" || url.trim() === ""}
            type="submit"
          >
            Add
          </button>
        </div>
      </form>
    </ModalOverlay>
  );
};
