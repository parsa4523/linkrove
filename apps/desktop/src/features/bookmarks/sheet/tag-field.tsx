// Tags field of the bookmark sheet — active chips with explicit remove button,
// auto-focused inline input with existing-tag autocomplete suggestions, and
// error line. Commits flow through sheet/commits.ts helpers.
import { MAX_TAG_NAME_LEN } from "@bookmark/schema/schema";
import { useMemo, useRef, useState } from "react";

import { TagChip, tagChipVariants } from "../../../ui/tag-chip";
import { textFieldVariants } from "../../../ui/text-field";

interface TagFieldProps {
  readonly availableTags?: readonly string[];
  readonly error: string | null;
  readonly onAddByName: (rawName: string) => boolean;
  readonly onClearError?: () => void;
  readonly onRemove: (label: string) => void;
  readonly tags: readonly {
    readonly label: string;
    readonly tagId: string | null;
  }[];
}

const MAX_SUGGESTIONS = 6;

export const TagField = ({
  availableTags = [],
  error,
  onAddByName,
  onClearError,
  onRemove,
  tags,
}: TagFieldProps) => {
  const [inputOpen, setInputOpen] = useState(false);
  const [draft, setDraft] = useState("");
  // Enter and the blur that follows it can both reach closeInput before the
  // state update unmounts the input; submit once per draft.
  const submittedRef = useRef(false);

  const suggestions = useMemo(() => {
    const activeSet = new Set(tags.map((tag) => tag.label.toLowerCase()));
    const query = draft.trim().toLowerCase();
    return availableTags
      .filter((name) => {
        const lowered = name.toLowerCase();
        if (activeSet.has(lowered)) {
          return false;
        }
        return query === "" || lowered.includes(query);
      })
      .slice(0, MAX_SUGGESTIONS);
  }, [availableTags, draft, tags]);

  const submitTag = (raw: string, keepOpen: boolean): void => {
    const ok = onAddByName(raw);
    if (!ok) {
      submittedRef.current = false;
      return;
    }
    setDraft("");
    if (!keepOpen) {
      setInputOpen(false);
    }
  };

  const closeInput = (): void => {
    if (submittedRef.current) {
      setInputOpen(false);
      return;
    }
    submittedRef.current = true;
    submitTag(draft, false);
  };

  const openInput = (): void => {
    submittedRef.current = false;
    onClearError?.();
    setInputOpen(true);
  };

  const input = inputOpen ? (
    <input
      aria-label="New tag name"
      autoFocus
      className={textFieldVariants({ className: "w-35 rounded-full" })}
      maxLength={MAX_TAG_NAME_LEN}
      onBlur={closeInput}
      onChange={(event) => {
        setDraft(event.target.value);
        if (error !== null) {
          onClearError?.();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          submittedRef.current = true;
          submitTag(draft, false);
        }
        if (event.key === "Escape") {
          // Consume Escape so the sheet shell doesn't close too: sheet-shell
          // ignores Escape when defaultPrevented; stopPropagation also keeps
          // it off the native window listener.
          event.preventDefault();
          event.stopPropagation();
          setInputOpen(false);
          setDraft("");
          onClearError?.();
        }
      }}
      placeholder="New tag"
      value={draft}
    />
  ) : (
    <TagChip label="+ Add tag" onClick={openInput} variant="add" />
  );

  const activeChipStyles = tagChipVariants({ variant: "active" });

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {tags.map((tag) => (
          <button
            aria-label={`Remove tag ${tag.label}`}
            className={activeChipStyles.root({ className: "group" })}
            data-variant="active"
            key={tag.tagId ?? tag.label.toLowerCase()}
            onClick={() => {
              onRemove(tag.label);
            }}
            type="button"
          >
            <span aria-hidden className={activeChipStyles.dot()} />
            <span>{tag.label}</span>
            <span
              aria-hidden
              className="ml-0.5 text-current opacity-65 transition-opacity group-hover:opacity-100"
            >
              ×
            </span>
          </button>
        ))}
        {input}
      </div>
      {inputOpen && suggestions.length > 0 ? (
        <div
          aria-label="Tag suggestions"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="text-ink-3 text-xs">Existing:</span>
          {suggestions.map((name) => (
            <button
              className="border-line bg-sunk text-ink-2 hover:border-accent hover:text-ink rounded-full border border-dashed px-2 py-0.5 text-xs transition-colors"
              key={name}
              onMouseDown={(event) => {
                // Prevent input blur from closing before the click commits.
                event.preventDefault();
                submitTag(name, true);
              }}
              type="button"
            >
              + {name}
            </button>
          ))}
        </div>
      ) : null}
      {error === null ? null : (
        <p className="text-danger text-xs" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};
