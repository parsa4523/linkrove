// CollectionForm: the collection section's inline create/rename input row.
import { useState } from "react";

interface CollectionFormProps {
  readonly autoFocus?: boolean;
  readonly depth: number;
  readonly initial?: string;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onCommit: (title: string) => void;
}

export const CollectionForm = ({
  depth,
  initial = "",
  label,
  onCancel,
  onCommit,
}: CollectionFormProps) => {
  const [draft, setDraft] = useState(initial);
  const commit = (): void => {
    const trimmed = draft.trim();
    if (trimmed !== "") {
      onCommit(trimmed);
      return;
    }
    onCancel();
  };
  return (
    <form
      className="py-0.5"
      style={{ paddingLeft: `${String(depth * 12 + 6)}px` }}
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
    >
      <input
        aria-label={label}
        autoFocus
        className="border-line bg-surface text-ink placeholder-ink-faint focus:border-ink-3 rounded-row w-full border px-2 py-1 text-xs outline-none"
        onBlur={commit}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onCancel();
          }
        }}
        placeholder="Collection name"
        value={draft}
      />
    </form>
  );
};
