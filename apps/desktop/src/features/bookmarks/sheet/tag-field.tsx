// Tags field of the bookmark sheet — active chips (click = untag), the dashed
// add chip opening an inline input, and the error line. Commits flow through
// sheet/commits.ts helpers.
import { useRef, useState } from "react";

import { TagChip } from "../../../ui/tag-chip";

interface TagFieldProps {
  readonly error: string | null;
  readonly onAddByName: (rawName: string) => void;
  readonly onRemove: (label: string) => void;
  readonly tags: readonly {
    readonly label: string;
    readonly tagId: string | null;
  }[];
}

export const TagField = ({
  error,
  onAddByName,
  onRemove,
  tags,
}: TagFieldProps) => {
  const [inputOpen, setInputOpen] = useState(false);
  const [draft, setDraft] = useState("");
  // Enter and the blur that follows it can both reach closeInput before the
  // state update unmounts the input; submit once per draft.
  const submittedRef = useRef(false);
  const closeInput = (): void => {
    if (submittedRef.current) {
      setInputOpen(false);
      return;
    }
    submittedRef.current = true;
    onAddByName(draft);
    setInputOpen(false);
    setDraft("");
  };
  const openInput = (): void => {
    submittedRef.current = false;
    setInputOpen(true);
  };

  const input = inputOpen ? (
    <input
      aria-label="New tag name"
      className="tfield w-[140px] rounded-full"
      onBlur={closeInput}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          closeInput();
        }
        if (event.key === "Escape") {
          // Consume Escape so the sheet shell doesn't close too: sheet-shell
          // ignores Escape when defaultPrevented; stopPropagation also keeps
          // it off the native window listener.
          event.preventDefault();
          event.stopPropagation();
          setInputOpen(false);
          setDraft("");
        }
      }}
      placeholder="New tag"
      value={draft}
    />
  ) : (
    <TagChip label="+ Add tag" onClick={openInput} variant="add" />
  );

  return (
    <>
      {tags.map((tag) => (
        <button
          aria-label={`Remove tag ${tag.label}`}
          className="tc app-no-drag group"
          data-variant="active"
          key={tag.tagId ?? tag.label}
          onClick={() => {
            onRemove(tag.label);
          }}
          type="button"
        >
          <span aria-hidden className="tc-dot" />
          <span>{tag.label}</span>
          <span
            aria-hidden
            className="ml-0.5 text-current opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
          >
            ×
          </span>
        </button>
      ))}
      {input}
      {error === null ? null : (
        <p className="text-danger text-xs" role="alert">
          {error}
        </p>
      )}
    </>
  );
};
