import type { PageMetadata } from "@bookmark/extension-protocol";
// Bookmark side-sheet — the one-sheet rule's single surface (Doop frames
// x7dlFZAzdj / 3FAa_seBZr). Layout shell over sheet/* helpers: commit logic
// lives in sheet/commits.ts; the collection/tag fields and footer are their
// own components. Replaces the add/edit/move-to/tag-picker dialogs.
import {
  bookmarks as bookmarkQueries,
  tags as tagQueries,
} from "@bookmark/schema/queries";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { useAppStore } from "../../livestore/store";
import { AspectRatioPicker } from "../../ui/aspect-ratio";
import { FieldRow } from "../../ui/field-row";
import { SCRIM_FADE } from "../../ui/motion";
import { SheetShell } from "../../ui/sheet-shell";
import { UrlPreview } from "../../ui/url-preview";
import { usePageMetadata } from "./cards/use-page-metadata";
import { buildCollectionTree } from "./collection-model";
import { CollectionField } from "./sheet/collection-field";
import {
  addTagByName,
  autoTitleTarget,
  commitAdd,
  commitAspect,
  commitField,
  displayTagsOf,
  displayUrlOf,
  excludedOf,
  isValidUrl,
  toggleTag,
} from "./sheet/commits";
import type { NodeRow, TreeRow } from "./sheet/commits";
import { SheetFields, SheetMeta } from "./sheet/sheet-fields";
import { SheetFooter } from "./sheet/sheet-footer";
import { TagField } from "./sheet/tag-field";

export type SheetRequest = { mode: "add" } | { mode: "edit"; nodeId: string };

const mediaOf = (metadata: PageMetadata | null): ReactNode => {
  const image =
    typeof metadata?.image === "string" && metadata.image !== ""
      ? metadata.image
      : null;
  if (image === null) {
    return null;
  }
  return <img alt="Page preview" src={image} />;
};

const previewUrlOf = (url: string): string => {
  if (url === "") {
    return "No URL yet";
  }
  return displayUrlOf(url);
};

const isFetching = (
  isEdit: boolean,
  focused: boolean,
  metadata: PageMetadata | null
): boolean => !isEdit && focused && metadata === null;

interface BookmarkSheetProps {
  readonly currentCollectionId: string | null;
  readonly onClose: () => void;
  readonly onCommitEdit: (args: {
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly onMove: (nodeId: string, collectionId: string | null) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly request: SheetRequest | null;
}

interface SheetBodyProps {
  readonly collections: ReturnType<typeof buildCollectionTree>;
  readonly currentCollectionId: string | null;
  readonly node: NodeRow | null;
  readonly onClose: () => void;
  readonly onCommitEdit: (args: {
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly onMove: (nodeId: string, collectionId: string | null) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly request: SheetRequest;
  readonly store: ReturnType<typeof useAppStore>;
  readonly treeRows: readonly TreeRow[];
}

export const SheetBody = ({
  collections,
  currentCollectionId,
  node,
  onClose,
  onCommitEdit,
  onMove,
  onTrash,
  request,
  store,
  treeRows,
}: SheetBodyProps) => {
  const isEdit = request.mode === "edit";
  const [collectionId, setCollectionId] = useState<string | null>(
    node?.parentId ?? currentCollectionId
  );
  const [error, setError] = useState<string | null>(null);
  const [pendingTags, setPendingTags] = useState<string[]>([]);
  const [title, setTitle] = useState(node?.title ?? "");
  const [url, setUrl] = useState(node?.url ?? "");
  const [autoTitle, setAutoTitle] = useState(false);
  const [urlFocused, setUrlFocused] = useState(false);

  const allNames = store.useQuery(tagQueries.allNames());
  const nodeTagRows = store.useQuery(tagQueries.forNode(node?.id ?? ""));
  const targetRows = store.useQuery(
    bookmarkQueries.inCollection(collectionId ?? "")
  );

  const effectiveUrl = isValidUrl(url) ? url : null;
  const metadata = usePageMetadata(effectiveUrl);
  const fetchedTitle = metadata?.title ?? null;
  useEffect(() => {
    const target = autoTitleTarget({
      auto: autoTitle,
      current: title,
      fetched: fetchedTitle,
      isEdit,
    });
    if (target === null) {
      return;
    }
    setAutoTitle(true);
    setTitle(target);
  }, [autoTitle, fetchedTitle, isEdit, title]);

  const excluded = excludedOf(isEdit, node?.id ?? null, treeRows);
  const displayTags = displayTagsOf({
    edit: isEdit,
    nodeTagRows,
    pendingTags,
  });

  const commitFieldHere = (): void => {
    commitField({ node, onCommit: onCommitEdit, title, url });
  };
  const handleAddTag = (rawName: string): void => {
    addTagByName({
      allNames,
      mode: request.mode,
      nodeId: node?.id ?? null,
      nodeTagRows,
      onError: setError,
      onPendingAdd: (name) => {
        setPendingTags((previous) =>
          previous.includes(name) ? previous : [...previous, name]
        );
      },
      onReset: () => {
        setError(null);
      },
      onToggle: (tagId) => {
        toggleTag(store, nodeTagRows, node?.id ?? "", tagId);
      },
      rawName,
      store,
    });
  };

  return (
    <>
      <motion.div
        animate={{ opacity: 1 }}
        className="app-no-drag fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px]"
        exit={{ opacity: 0 }}
        initial={{ opacity: 0 }}
        onClick={onClose}
        transition={SCRIM_FADE}
      />
      <SheetShell
        footer={
          <SheetFooter
            canAdd={title.trim() !== "" && isValidUrl(url.trim())}
            isEdit={isEdit}
            node={node}
            onAdd={() => {
              commitAdd(store, {
                allNames,
                clientId: store.clientId,
                collectionId,
                onClose,
                pendingTags,
                siblingOrderKeys: targetRows.map((row) => row.orderKey),
                title,
                url,
              });
            }}
            onArchive={() => {
              if (node !== null) {
                onTrash(node.id);
                onClose();
              }
            }}
            onClose={onClose}
            onCopy={() => {
              void navigator.clipboard.writeText(url.trim());
            }}
            onOpen={() => {
              const target = url.trim();
              if (isValidUrl(target)) {
                window.open(target, "_blank", "noopener,noreferrer");
              }
            }}
          />
        }
        onClose={onClose}
        title={isEdit ? "Edit bookmark" : "Add bookmark"}
      >
        <UrlPreview
          loading={isFetching(isEdit, urlFocused, metadata)}
          media={mediaOf(metadata)}
          url={previewUrlOf(url)}
        />

        <SheetFields
          autoTitle={autoTitle}
          fetchedTitle={fetchedTitle}
          isEdit={isEdit}
          onTitleChange={(value) => {
            setTitle(value);
            setAutoTitle(false);
          }}
          onTitleCommit={commitFieldHere}
          onUrlChange={setUrl}
          onUrlCommit={commitFieldHere}
          onUrlFocus={setUrlFocused}
          title={title}
          url={url}
        />
        <FieldRow label="Collection">
          <CollectionField
            collections={collections}
            collectionId={collectionId}
            excluded={excluded}
            treeRows={treeRows}
            onPick={(picked) => {
              if (isEdit && node !== null) {
                onMove(node.id, picked);
              }
              setCollectionId(picked);
            }}
          />
        </FieldRow>
        <FieldRow label="Tags">
          <TagField
            error={error}
            onAddByName={handleAddTag}
            onRemove={(label) => {
              if (isEdit) {
                const match = nodeTagRows.find(
                  (row) => row.name === label && row.removedAt === null
                );
                if (match !== undefined) {
                  toggleTag(store, nodeTagRows, node?.id ?? "", match.tagId);
                }
              } else {
                setPendingTags((previous) =>
                  previous.filter((name) => name !== label)
                );
              }
            }}
            tags={displayTags}
          />
        </FieldRow>
        {isEdit && node !== null ? (
          <>
            <FieldRow label="Aspect">
              <AspectRatioPicker
                aspect={node.aspect}
                onPick={(picked) => {
                  commitAspect(store, node.id, picked);
                }}
              />
            </FieldRow>
            <SheetMeta node={node} />
          </>
        ) : null}
      </SheetShell>
    </>
  );
};

export const BookmarkSheet = ({
  currentCollectionId,
  onClose,
  onCommitEdit,
  onMove,
  onTrash,
  request,
}: BookmarkSheetProps) => {
  const store = useAppStore();
  const nodeId = request?.mode === "edit" ? request.nodeId : "";
  const [row] = store.useQuery(bookmarkQueries.byId(nodeId));
  const treeRows = store.useQuery(bookmarkQueries.tree());
  const collections = useMemo(() => buildCollectionTree(treeRows), [treeRows]);

  // AnimatePresence persists across close so the sheet's exit slide plays.
  const mounted =
    request !== null &&
    (request.mode === "add" || (nodeId !== "" && row !== undefined));

  return (
    <AnimatePresence>
      {mounted ? (
        <SheetBody
          collections={collections}
          currentCollectionId={currentCollectionId}
          key={request.mode === "edit" ? request.nodeId : "add"}
          node={request.mode === "edit" ? row : null}
          onClose={onClose}
          onCommitEdit={onCommitEdit}
          onMove={onMove}
          onTrash={onTrash}
          request={request}
          store={store}
          treeRows={treeRows}
        />
      ) : null}
    </AnimatePresence>
  );
};
