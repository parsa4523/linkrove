// Title/URL fields of the bookmark sheet — edit mode is Title-first, add mode
// is URL-first with the "Fetched from page" chip. Meta line lives in SheetMeta.
import { FieldRow } from "../../../ui/field-row";
import { TextField } from "../../../ui/text-field";
import type { NodeRow } from "./commits";
import { savedLabelOf } from "./commits";

interface SheetFieldsProps {
  readonly autoTitle: boolean;
  readonly fetchedTitle: string | null;
  readonly isEdit: boolean;
  readonly onTitleChange: (value: string) => void;
  readonly onTitleCommit: () => void;
  readonly onUrlChange: (value: string) => void;
  readonly onUrlCommit: () => void;
  readonly onUrlFocus: (focused: boolean) => void;
  readonly title: string;
  /** URL non-empty but unparseable — explains the disabled Add button. */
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
  autoTitle,
  fetchedTitle,
  isEdit,
  onTitleChange,
  onTitleCommit,
  onUrlChange,
  onUrlCommit,
  onUrlFocus,
  title,
  urlInvalid,
  url,
}: SheetFieldsProps) => {
  const urlHint = urlInvalid ? (
    <p className="text-danger text-[11px] leading-none" role="alert">
      Enter a valid link
    </p>
  ) : null;
  if (isEdit) {
    return (
      <>
        <FieldRow first label="Title">
          <TextField
            autoFocus
            onBlur={onTitleCommit}
            onChange={onTitleChange}
            onKeyDown={commitOnEnter}
            value={title}
          />
        </FieldRow>
        <FieldRow label="URL">
          <TextField
            onBlur={onUrlCommit}
            onChange={onUrlChange}
            onKeyDown={commitOnEnter}
            type="url"
            value={url}
          />
          {urlHint}
        </FieldRow>
      </>
    );
  }
  return (
    <>
      <FieldRow first label="URL">
        <TextField
          autoFocus
          onBlur={() => {
            onUrlFocus(false);
          }}
          onChange={onUrlChange}
          onFocus={() => {
            onUrlFocus(true);
          }}
          type="url"
          value={url}
        />
        {urlHint}
      </FieldRow>
      <FieldRow label="Title">
        <TextField onChange={onTitleChange} value={title} />
        {autoTitle && fetchedTitle !== null && fetchedTitle !== "" ? (
          <span className="fetched">
            <svg
              aria-hidden
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.4"
              viewBox="0 0 24 24"
              width="12"
            >
              <path d="m5 13 4 4L19 7" />
            </svg>
            Fetched from page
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
  return <div className="meta">{savedLabelOf(node.createdAt)}</div>;
};
