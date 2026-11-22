// Recursive collection tree inside the sheet's collection popover (port of the
// old move-to dialog's option tree, restyled to the sheet system).
export interface CollectionOptionNode {
  readonly children: CollectionOptionNode[];
  readonly id: string;
  readonly title: string;
}

interface CollectionOptionsProps {
  readonly collections: CollectionOptionNode[];
  readonly collectionId: string | null;
  readonly depth: number;
  readonly excluded: ReadonlySet<string>;
  readonly onPick: (collectionId: string) => void;
}

const optionClassOf = (current: boolean, excluded: boolean): string => {
  if (excluded) {
    return "text-ink-3/60 cursor-not-allowed";
  }
  if (current) {
    return "bg-accent-soft text-[var(--color-accent-deep)] font-medium";
  }
  return "text-ink-2 hover:bg-sunk";
};

export const CollectionOptions = ({
  collections,
  collectionId,
  depth,
  excluded,
  onPick,
}: CollectionOptionsProps) => (
  <>
    {collections.map((collection) => {
      const isCurrent = collection.id === collectionId;
      const isExcluded = excluded.has(collection.id);
      return (
        <div key={collection.id}>
          <button
            aria-selected={isCurrent && !isExcluded}
            className={`w-full truncate rounded-md px-2 py-1.5 text-left text-sm ${optionClassOf(isCurrent, isExcluded)}`}
            disabled={isExcluded}
            onClick={() => {
              onPick(collection.id);
            }}
            role="option"
            style={{ paddingLeft: `${String(depth * 14 + 6)}px` }}
            type="button"
          >
            {collection.title === "" ? "Untitled" : collection.title}
          </button>
          {collection.children.length > 0 ? (
            <CollectionOptions
              collectionId={collectionId}
              collections={collection.children}
              depth={depth + 1}
              excluded={excluded}
              onPick={onPick}
            />
          ) : null}
        </div>
      );
    })}
  </>
);
