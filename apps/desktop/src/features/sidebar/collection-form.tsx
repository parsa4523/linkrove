// CollectionForm: the collection section's inline create/rename input row.
import { MAX_COLLECTION_NAME_LEN } from "@linkrove/schema/schema";
import { useState } from "react";

interface CollectionFormProps {
  readonly "data-id"?: string;
  readonly depth: number;
  readonly initial?: string;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onCommit: (title: string) => void;
}

export const CollectionForm = ({
  "data-id": dataId,
  depth,
  initial = "",
  label,
  onCancel,
  onCommit,
}: CollectionFormProps) => {
  const [draft, setDraft] = useState(initial);
  const commit = (): void => {
    const trimmed = draft.trim().slice(0, MAX_COLLECTION_NAME_LEN);
    if (trimmed !== "") {
      try {
        onCommit(trimmed);
      } catch (error) {
        console.error("[collections] commit failed:", error);
        onCancel();
      }
      return;
    }
    onCancel();
  };
  return (
    <form
      className="py-0.5"
      data-id={dataId}
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
      style={{ paddingLeft: `${String(depth * 12 + 6)}px` }}
    >
      <input
        aria-label={label}
        autoFocus
        className="border-line bg-surface text-ink placeholder-ink-faint focus:border-ink-3 rounded-row w-full border px-2 py-1 text-xs outline-none"
        maxLength={MAX_COLLECTION_NAME_LEN}
        onBlur={commit}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // This input owns the key: keep the sheet/palette handlers from
            // also reacting to it.
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        placeholder="Collection name"
        value={draft}
      />
    </form>
  );
};
