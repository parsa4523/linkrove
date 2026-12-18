import type { PageMetadata } from "@linkrove/extension-protocol";
// Bookmark side-sheet — the one-sheet rule's single surface. Layout shell over
// sheet/* helpers: state & commit logic live in use-sheet-state.ts / commits.ts.
import {
  bookmarks as bookmarkQueries,
  collections as collectionQueries,
  tags as tagQueries,
} from "@linkrove/schema/queries";
import { Star } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { useQueries } from "../../evolu/store";
import { detectSite } from "../../lib/site-detect";
import { AspectRatioPicker } from "../../ui/aspect-ratio";
import { CardSizePicker } from "../../ui/card-size-picker";
import { ConfirmDialog } from "../../ui/confirm-dialog";
import { FieldRow } from "../../ui/field-row";
import { SCRIM_FADE } from "../../ui/motion";
import { SheetShell, sheetShellVariants } from "../../ui/sheet-shell";
import { UrlPreview } from "../../ui/url-preview";
import { Favicon } from "./cards/favicon";
import { buildCollectionTree } from "./collection-model";
import { CollectionField } from "./sheet/collection-field";
import { displayUrlOf } from "./sheet/commits";
import type {
  DuplicateCandidateRow,
  NodeRow,
  NodeTagRow,
  TagNameRow,
  TreeRow,
} from "./sheet/commits";
import { SheetBanners } from "./sheet/sheet-banners";
import { SheetFields, SheetMeta } from "./sheet/sheet-fields";
import { SheetFooter } from "./sheet/sheet-footer";
import { TagField } from "./sheet/tag-field";
import { useSheetState } from "./sheet/use-sheet-state";

export type SheetRequest = { mode: "add" } | { mode: "edit"; nodeId: string };

const sheetNodeOf = (
  row:
    | {
        readonly aspect: string | null;
        readonly cardSize?: string | null;
        readonly createdAt: string | null;
        readonly description: string | null;
        readonly favoritedAt: string | null;
        readonly id: string;
        readonly parentId: string | null;
        readonly title: string | null;
        readonly url: string | null;
      }
    | undefined
): NodeRow | null => {
  if (row === undefined) {
    return null;
  }
  return {
    aspect: row.aspect,
    cardSize: row.cardSize ?? null,
    createdAt: row.createdAt,
    description: row.description,
    favoritedAt: row.favoritedAt,
    id: row.id,
    parentId: row.parentId,
    title: row.title ?? "",
    url: row.url ?? "",
  };
};

const previewUrlOf = (effectiveUrl: string | null, rawUrl: string): string => {
  if (effectiveUrl !== null) {
    return displayUrlOf(effectiveUrl);
  }
  const trimmed = rawUrl.trim();
  return trimmed === "" ? "No URL yet" : displayUrlOf(trimmed);
};

const SheetFavoriteButton = ({
  favorited,
  onToggle,
}: {
  readonly favorited: boolean;
  readonly onToggle: () => void;
}) => (
  <button
    aria-label={favorited ? "Remove from favorites" : "Add to favorites"}
    aria-pressed={favorited}
    className={sheetShellVariants().closeButton({
      className: favorited ? "text-warn" : undefined,
    })}
    onClick={onToggle}
    title={favorited ? "Favorited" : "Add to favorites"}
    type="button"
  >
    <Star
      className="size-4"
      fill={favorited ? "currentColor" : "none"}
      strokeWidth={1.8}
    />
  </button>
);

const SheetPreviewBlock = ({
  coverRef,
  effectiveUrl,
  loading,
  metadata,
  title,
  url,
}: {
  readonly coverRef: string | null;
  readonly effectiveUrl: string | null;
  readonly loading: boolean;
  readonly metadata: PageMetadata | null;
  readonly title: string;
  readonly url: string;
}) => {
  const site = detectSite(effectiveUrl ?? "");
  const remoteImage =
    typeof metadata?.image === "string" && metadata.image !== ""
      ? metadata.image
      : null;
  const mediaSrc = coverRef ?? remoteImage;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [mediaSrc]);

  const media: ReactNode =
    mediaSrc === null || failedSrc === mediaSrc ? null : (
      <img
        alt="Page preview"
        onError={() => {
          setFailedSrc(mediaSrc);
        }}
        src={mediaSrc}
      />
    );

  return (
    <UrlPreview
      description={metadata?.description ?? null}
      emptyLabel={
        effectiveUrl === null
          ? "Paste or enter a URL to preview"
          : "No preview captured"
      }
      favicon={
        effectiveUrl === null ? undefined : (
          <Favicon
            host={site.domain}
            logoUrl={metadata?.logo ?? null}
            pageUrl={effectiveUrl}
            title={title}
          />
        )
      }
      isSecure={effectiveUrl !== null && effectiveUrl.startsWith("https://")}
      loading={loading}
      media={media}
      siteName={site.brand ?? (site.domain || null)}
      title={metadata?.title ?? null}
      url={previewUrlOf(effectiveUrl, url)}
    />
  );
};

interface BookmarkSheetProps {
  readonly currentCollectionId: string | null;
  readonly onAdded?: (nodeId: string) => void;
  readonly onClose: () => void;
  readonly onCommitEdit: (args: {
    description?: string | null;
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly onCreateCollection?: (
    parentId: string | null,
    title: string
  ) => string;
  readonly onMove: (nodeId: string, collectionId: string | null) => void;
  readonly onOpenExisting?: (nodeId: string) => void;
  readonly onRestore?: (nodeId: string, force?: boolean) => void;
  readonly onToggleFavorite?: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly request: SheetRequest | null;
}

interface SheetBodyProps {
  readonly allBookmarkRows: readonly DuplicateCandidateRow[];
  readonly allNames: readonly TagNameRow[];
  readonly collections: ReturnType<typeof buildCollectionTree>;
  readonly currentCollectionId: string | null;
  readonly node: NodeRow | null;
  readonly nodeTagRows: readonly NodeTagRow[];
  readonly onAdded?: (nodeId: string) => void;
  readonly onClose: () => void;
  readonly onCommitEdit: (args: {
    description?: string | null;
    nodeId: string;
    title: string;
    url: string | null;
  }) => void;
  readonly onCreateCollection?: (
    parentId: string | null,
    title: string
  ) => string;
  readonly onMove: (nodeId: string, collectionId: string | null) => void;
  readonly onOpenExisting?: (nodeId: string) => void;
  readonly onRestore?: (nodeId: string, force?: boolean) => void;
  readonly onToggleFavorite?: (nodeId: string, next: boolean) => void;
  readonly onTrash: (nodeId: string) => void;
  readonly request: SheetRequest;
  readonly treeRows: readonly TreeRow[];
}

export const SheetBody = ({
  allBookmarkRows,
  allNames,
  collections,
  currentCollectionId,
  node,
  nodeTagRows,
  onAdded,
  onClose,
  onCommitEdit,
  onCreateCollection,
  onMove,
  onOpenExisting,
  onRestore,
  onToggleFavorite,
  onTrash,
  request,
  treeRows,
}: SheetBodyProps) => {
  const s = useSheetState({
    allBookmarkRows,
    allNames,
    currentCollectionId,
    mode: request.mode,
    node,
    nodeTagRows,
    onAdded,
    onClose,
    onCommitEdit,
    onCreateCollection,
    onMove,
    onToggleFavorite,
    treeRows,
  });

  return (
    <>
      <motion.div
        animate={{ opacity: 1 }}
        aria-hidden
        className="app-no-drag fixed inset-0 z-40 bg-black/25 backdrop-blur-xs"
        exit={{ opacity: 0 }}
        initial={{ opacity: 0 }}
        onClick={s.requestClose}
        transition={SCRIM_FADE}
      />
      <SheetShell
        footer={
          <SheetFooter
            canAdd={s.canAdd}
            copyLabel={s.copied ? "Copied" : undefined}
            isEdit={s.isEdit}
            node={node}
            onAdd={s.submitSingle}
            onAddAnother={() => {
              s.submitAdd(true);
            }}
            onArchive={() => {
              if (node !== null) {
                onTrash(node.id);
              }
            }}
            onClose={s.requestClose}
            onCopy={s.handleCopy}
            onOpen={s.handleOpen}
          />
        }
        headerActions={
          <SheetFavoriteButton
            favorited={s.isFavorited}
            onToggle={s.handleToggleFavorite}
          />
        }
        onClose={s.requestClose}
        title={s.isEdit ? "Edit bookmark" : "Add bookmark"}
      >
        <SheetBanners
          clipboardOffer={s.clipboardOffer}
          duplicateMatch={s.duplicateMatch}
          onDismissClipboard={() => {
            s.setClipboardDismissed(true);
          }}
          onOpenExisting={onOpenExisting}
          onPasteClipboard={(nextUrl) => {
            s.setUrl(nextUrl);
            s.setSavedAnotherBanner(false);
          }}
          onRestore={onRestore}
          savedAnother={s.savedAnother}
          showClipboardOffer={s.showClipboardOffer}
          treeRows={treeRows}
        />

        <SheetPreviewBlock
          coverRef={s.coverRef}
          effectiveUrl={s.effectiveUrl}
          loading={s.metadataLoading}
          metadata={s.metadata}
          title={s.title}
          url={s.url}
        />

        <SheetFields
          autoDescription={s.autoDescription}
          autoTitle={s.autoTitle}
          description={s.description}
          fetchedTitle={s.metadata?.title ?? null}
          isEdit={s.isEdit}
          metadataLoading={s.metadataLoading}
          onDescriptionChange={(value) => {
            s.setDescription(value);
            s.setAutoDescription(false);
          }}
          onDescriptionCommit={s.commitFieldHere}
          onSubmitAdd={s.submitSingle}
          onTitleChange={(value) => {
            s.setTitle(value);
            s.setAutoTitle(false);
          }}
          onTitleCommit={s.commitFieldHere}
          onUrlBlur={s.handleUrlBlur}
          onUrlChange={(value) => {
            s.setUrl(value);
            s.setSavedAnotherBanner(false);
            if (value.trim() === "") {
              s.setUrlTouched(false);
            }
          }}
          onUrlFocus={() => {
            // Focus no longer drives preview shimmer; metadataLoading does.
          }}
          showSchemeHint={s.showSchemeHint}
          title={s.title}
          url={s.url}
          urlInvalid={s.urlInvalid}
        />
        <FieldRow label="Collection">
          <CollectionField
            collections={collections}
            collectionId={s.collectionId}
            excluded={s.excluded}
            onCreateCollection={s.handleCreateCollection}
            onPick={s.handlePickCollection}
            treeRows={treeRows}
          />
        </FieldRow>
        <FieldRow label="Tags">
          <TagField
            availableTags={s.availableTagNames}
            error={s.error}
            onAddByName={s.handleAddTag}
            onClearError={() => {
              s.setError(null);
            }}
            onRemove={s.handleRemoveTag}
            tags={s.displayTags}
          />
        </FieldRow>
        <FieldRow label="Card size">
          <CardSizePicker
            onPick={s.handlePickCardSize}
            size={s.cardSizeValue}
          />
        </FieldRow>
        {s.coverRef !== null && s.cardSizeValue !== "compact" ? (
          <FieldRow label="Cover crop">
            <AspectRatioPicker
              aspect={s.aspectValue}
              onPick={s.handlePickAspect}
            />
          </FieldRow>
        ) : null}
        {s.isEdit && node !== null ? <SheetMeta node={node} /> : null}
      </SheetShell>
      <ConfirmDialog
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        description={
          s.isEdit
            ? "Your unsaved changes contain an invalid title or URL and cannot be saved. Discard them?"
            : "You have unsaved details in this bookmark. Discard them?"
        }
        onConfirm={() => {
          onClose();
        }}
        onOpenChange={s.setDiscardConfirmOpen}
        open={s.discardConfirmOpen}
        title={
          s.isEdit ? "Discard unsaved changes?" : "Discard unsaved bookmark?"
        }
        variant="danger"
      />
    </>
  );
};

const SHEET_QUERIES = [
  bookmarkQueries.allIncludingTrashed(),
  collectionQueries.tree(),
  tagQueries.allNames(),
  tagQueries.allBookmarkTags(),
] as const;

type BookmarkSheetInnerProps = Omit<BookmarkSheetProps, "request"> & {
  readonly request: SheetRequest;
};

const BookmarkSheetInner = ({
  currentCollectionId,
  onAdded,
  onClose,
  onCommitEdit,
  onCreateCollection,
  onMove,
  onOpenExisting,
  onRestore,
  onToggleFavorite,
  onTrash,
  request,
}: BookmarkSheetInnerProps) => {
  const [allBookmarkRowsRaw, collectionRows, allNames, allBookmarkTags] =
    useQueries([...SHEET_QUERIES]);
  const allBookmarkRows = useMemo(
    () => allBookmarkRowsRaw.filter((item) => item.isDeleted !== 1),
    [allBookmarkRowsRaw]
  );
  const treeRows = useMemo(
    () =>
      collectionRows.map((row2) => ({
        id: row2.id,
        parentId: row2.parentId,
        title: row2.name,
      })),
    [collectionRows]
  );
  const collections = useMemo(() => buildCollectionTree(treeRows), [treeRows]);

  const editNodeId = request.mode === "edit" ? request.nodeId : null;
  const row = useMemo(
    () =>
      editNodeId === null
        ? undefined
        : allBookmarkRows.find((item) => item.id === editNodeId),
    [allBookmarkRows, editNodeId]
  );
  const nodeTagRows = useMemo<NodeTagRow[]>(() => {
    if (editNodeId === null) {
      return [];
    }
    const liveTagNameById = new Map<string, string | null>();
    for (const tag of allNames) {
      if (tag.deletedAt === null) {
        liveTagNameById.set(tag.id, tag.name);
      }
    }
    const result: NodeTagRow[] = [];
    for (const joinRow of allBookmarkTags) {
      if (joinRow.bookmarkId !== editNodeId || joinRow.tagId === null) {
        continue;
      }
      const tagName = liveTagNameById.get(joinRow.tagId);
      if (tagName === undefined) {
        continue;
      }
      result.push({
        id: joinRow.id,
        name: tagName,
        removedAt: joinRow.removedAt,
        tagId: joinRow.tagId,
      });
    }
    return result;
  }, [allBookmarkTags, allNames, editNodeId]);

  if (request.mode === "edit" && (request.nodeId === "" || row === undefined)) {
    return null;
  }

  return (
    <SheetBody
      allBookmarkRows={allBookmarkRows}
      allNames={allNames}
      collections={collections}
      currentCollectionId={currentCollectionId}
      key={request.mode === "edit" ? request.nodeId : "add"}
      node={request.mode === "edit" ? sheetNodeOf(row) : null}
      nodeTagRows={nodeTagRows}
      onAdded={onAdded}
      onClose={onClose}
      onCommitEdit={onCommitEdit}
      onCreateCollection={onCreateCollection}
      onMove={onMove}
      onOpenExisting={onOpenExisting}
      onRestore={onRestore}
      onToggleFavorite={onToggleFavorite}
      onTrash={onTrash}
      request={request}
      treeRows={treeRows}
    />
  );
};

export const BookmarkSheet = ({ request, ...rest }: BookmarkSheetProps) => (
  <AnimatePresence>
    {request === null ? null : (
      <BookmarkSheetInner
        {...rest}
        key={request.mode === "edit" ? request.nodeId : "add"}
        request={request}
      />
    )}
  </AnimatePresence>
);
