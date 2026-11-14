// Edit-bookmark modal: renames/re-urls one row via the narrow nodeRenamed
// event (committed by App so pushes fire from one place). Bookmarks get a
// URL field; collections rename only — they always commit url: null.
import { bookmarks as bookmarkQueries } from "@bookmark/schema/queries";
import { useEffect, useState } from "react";

import { useAppStore } from "../../livestore/store";
import { ModalOverlay } from "../../ui/modal-overlay";

interface EditBookmarkDialogProps {
  nodeId: string | null;
  onClose: () => void;
  onCommit: (args: {
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  open: boolean;
}

const INPUT_CLASS =
  "border-line bg-canvas text-ink placeholder-ink-faint rounded-xl border px-3 py-2 text-sm outline-none focus:border-neutral-400";

export const EditBookmarkDialog = ({
  nodeId,
  onClose,
  onCommit,
  open,
}: EditBookmarkDialogProps) => {
  const store = useAppStore();
  const rows = store.useQuery(bookmarkQueries.byId(nodeId ?? ""));
  const [row] = rows;
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (open && row !== undefined) {
      setTitle(row.title);
      setUrl(row.url ?? "");
    }
  }, [open, row]);

  if (!open || nodeId === null || row === undefined) {
    return null;
  }
  const isCollection = row.kind === "collection";
  const trimmedTitle = title.trim();
  const trimmedUrl = isCollection ? null : url.trim();

  const save = (): void => {
    if (trimmedTitle === "") {
      return;
    }
    onCommit({ nodeId, title: trimmedTitle, url: trimmedUrl });
    onClose();
  };

  return (
    <ModalOverlay onClose={onClose}>
      <h2 className="text-ink text-sm font-semibold">
        {isCollection ? "Rename collection" : "Edit bookmark"}
      </h2>
      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          aria-label="Title"
          autoFocus
          className={INPUT_CLASS}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          placeholder="Title"
          value={title}
        />
        {isCollection ? null : (
          <input
            aria-label="URL"
            className={INPUT_CLASS}
            onChange={(event) => {
              setUrl(event.target.value);
            }}
            placeholder="https://example.com"
            value={url}
          />
        )}
        <div className="mt-2 flex justify-end gap-2">
          <button
            className="text-ink-soft hover:bg-surface-muted rounded-xl px-3 py-1.5 text-sm"
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className="rounded-xl bg-neutral-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-40"
            disabled={trimmedTitle === ""}
            type="submit"
          >
            Save
          </button>
        </div>
      </form>
    </ModalOverlay>
  );
};
