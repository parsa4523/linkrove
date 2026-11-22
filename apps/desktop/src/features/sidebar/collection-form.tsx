// CollectionForm: the collection section's inline create/rename input row.
// Also forwards the AnimatedBackground-injected props (pill positioning,
// data attrs, hover handlers) so the pill list can treat it as a row.
import { useState } from "react";
import type { MouseEventHandler, ReactNode } from "react";

interface CollectionFormProps {
  readonly autoFocus?: boolean;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly depth: number;
  readonly "data-checked"?: string;
  readonly "data-id"?: string;
  readonly initial?: string;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onCommit: (title: string) => void;
  readonly onMouseEnter?: MouseEventHandler<HTMLFormElement>;
  readonly onMouseLeave?: MouseEventHandler<HTMLFormElement>;
}

export const CollectionForm = ({
  children,
  className,
  "data-checked": dataChecked,
  "data-id": dataId,
  depth,
  initial = "",
  label,
  onCancel,
  onCommit,
  onMouseEnter,
  onMouseLeave,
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
      className={[className, "py-0.5"].filter(Boolean).join(" ")}
      data-checked={dataChecked}
      data-id={dataId}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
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
      {children}
    </form>
  );
};
