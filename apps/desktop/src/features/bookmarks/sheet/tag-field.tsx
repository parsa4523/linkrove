// Tags field of the bookmark sheet — active chips (click = untag), the dashed
// add chip opening an inline input, and the error line. Commits flow through
// sheet/commits.ts helpers.
import { useState } from "react";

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
  const closeInput = (): void => {
    onAddByName(draft);
    setInputOpen(false);
    setDraft("");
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
    <TagChip
      label="+ Add tag"
      onClick={() => {
        setInputOpen(true);
      }}
      variant="add"
    />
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
