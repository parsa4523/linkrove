// Title/URL/Description fields of the bookmark sheet — edit mode is Title-first,
// add mode is URL-first with auto-scheme indicator and "Fetched from page" chip.
// Note: URL and Title keep `data-slot="text-field"` as the first two inputs in
// `[data-slot="sheet-shell"]` so the smoke test selector order stays deterministic.
import {
  MAX_BOOKMARK_TITLE_LEN,
  MAX_DESCRIPTION_LEN,
  MAX_URL_LEN,
} from "@linkrove/schema/schema";
import { Check, Loader2 } from "lucide-react";
import { useId } from "react";

import { FieldRow } from "../../../ui/field-row";
import { TextField, textFieldVariants } from "../../../ui/text-field";
import type { NodeRow } from "./commits";
import { savedLabelOf } from "./commits";

interface SheetFieldsProps {
  readonly autoDescription: boolean;
  readonly autoTitle: boolean;
  readonly description: string;
  readonly fetchedTitle: string | null;
  readonly isEdit: boolean;
  readonly metadataLoading: boolean;
  readonly onDescriptionChange: (value: string) => void;
  readonly onDescriptionCommit: () => void;
  readonly onSubmitAdd?: () => void;
  readonly onTitleChange: (value: string) => void;
  readonly onTitleCommit: () => void;
  readonly onUrlBlur: () => void;
  readonly onUrlChange: (value: string) => void;
  readonly onUrlFocus: (focused: boolean) => void;
  readonly showSchemeHint: boolean;
  readonly title: string;
  /** URL non-empty but unparseable after blur/submit — explains disabled Add. */
  readonly urlInvalid: boolean;
  readonly url: string;
}

const commitOnEnter = (event: {
  readonly currentTarget: { readonly blur: () => void };
  readonly key: string;
}): void => {
  if (event.key === "Enter") {
    event.currentTarget.blur();
  }
};

export const SheetFields = ({
  autoDescription,
  autoTitle,
  description,
  fetchedTitle,
  isEdit,
  metadataLoading,
  onDescriptionChange,
  onDescriptionCommit,
  onSubmitAdd,
  onTitleChange,
  onTitleCommit,
  onUrlBlur,
  onUrlChange,
  onUrlFocus,
  showSchemeHint,
  title,
  urlInvalid,
  url,
}: SheetFieldsProps) => {
  const titleId = useId();
  const urlId = useId();
  const notesId = useId();

  const urlHint = urlInvalid ? (
    <p className="text-danger text-xs leading-none" role="alert">
      Enter a valid URL (e.g. https://example.com)
    </p>
  ) : null;

  const submitOnEnter = (event: {
    readonly key: string;
    readonly preventDefault: () => void;
  }): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      onSubmitAdd?.();
    }
  };

  if (isEdit) {
    return (
      <>
        <FieldRow first htmlFor={titleId} label="Title">
          <TextField
            autoFocus
            id={titleId}
            maxLength={MAX_BOOKMARK_TITLE_LEN}
            onBlur={onTitleCommit}
            onChange={onTitleChange}
            onKeyDown={commitOnEnter}
            value={title}
          />
        </FieldRow>
        <FieldRow htmlFor={urlId} label="URL">
          <TextField
            id={urlId}
            maxLength={MAX_URL_LEN}
            onBlur={onUrlBlur}
            onChange={onUrlChange}
            onKeyDown={commitOnEnter}
            type="url"
            value={url}
          />
          {urlHint}
        </FieldRow>
        <FieldRow htmlFor={notesId} label="Notes">
          <textarea
            className={textFieldVariants({ className: "min-h-15 resize-y" })}
            id={notesId}
            maxLength={MAX_DESCRIPTION_LEN}
            onBlur={onDescriptionCommit}
            onChange={(event) => {
              onDescriptionChange(event.target.value);
            }}
            placeholder="Optional description or note…"
            rows={2}
            value={description}
          />
        </FieldRow>
      </>
    );
  }

  return (
    <>
      <FieldRow first htmlFor={urlId} label="URL">
        <div className="relative w-full">
          <TextField
            autoFocus
            id={urlId}
            maxLength={MAX_URL_LEN}
            onBlur={() => {
              onUrlFocus(false);
              onUrlBlur();
            }}
            onChange={onUrlChange}
            onFocus={() => {
              onUrlFocus(true);
            }}
            onKeyDown={submitOnEnter}
            placeholder="https://example.com"
            type="url"
            value={url}
          />
          {showSchemeHint ? (
            <span className="bg-accent-soft text-accent-deep text-2xs pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md px-1.5 py-0.5 font-mono font-medium">
              https://
            </span>
          ) : null}
        </div>
        {urlHint}
      </FieldRow>
      <FieldRow htmlFor={titleId} label="Title">
        <TextField
          id={titleId}
          maxLength={MAX_BOOKMARK_TITLE_LEN}
          onChange={onTitleChange}
          onKeyDown={submitOnEnter}
          placeholder="Bookmark title"
          value={title}
        />
        {metadataLoading ? (
          <span className="text-ink-3 mt-1 inline-flex items-center gap-1.5 text-xs">
            <Loader2 className="size-3 animate-spin" />
            Fetching page info…
          </span>
        ) : null}
        {!metadataLoading &&
        autoTitle &&
        fetchedTitle !== null &&
        fetchedTitle !== "" ? (
          <span className="bg-accent-soft text-accent-deep mt-2 inline-flex items-center gap-1.25 rounded-full px-2.5 py-1 font-sans text-xs leading-none font-medium">
            <Check className="size-3" strokeWidth={2.4} />
            Fetched from page
          </span>
        ) : null}
      </FieldRow>
      <FieldRow htmlFor={notesId} label="Notes">
        <textarea
          className={textFieldVariants({ className: "min-h-14 resize-y" })}
          id={notesId}
          maxLength={MAX_DESCRIPTION_LEN}
          onChange={(event) => {
            onDescriptionChange(event.target.value);
          }}
          placeholder="Optional description or note…"
          rows={2}
          value={description}
        />
        {autoDescription && description.trim() !== "" ? (
          <span className="text-ink-3 text-xs">
            Auto-filled from page description
          </span>
        ) : null}
      </FieldRow>
    </>
  );
};

export const SheetMeta = ({ node }: { readonly node: NodeRow | null }) => {
  if (node === null) {
    return null;
  }
  return (
    <div className="text-ink-3 mt-4 font-sans text-xs leading-none">
      {savedLabelOf(node.createdAt)}
    </div>
  );
};
