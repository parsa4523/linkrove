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
        <TagChip
          key={tag.tagId ?? tag.label}
          label={tag.label}
          onClick={() => {
            onRemove(tag.label);
          }}
          variant="active"
        />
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
