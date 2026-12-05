// Sheet state hook: owns form fields, metadata auto-fill, clipboard offer,
// duplicate detection, tag/collection commits, and unsaved-draft guard so
// SheetBody stays a lean layout shell.
import type { PageMetadata } from "@bookmark/extension-protocol";
import type { NodeAspectValue, NodeSizeValue } from "@bookmark/schema/schema";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useEvolu } from "../../../evolu/store";
import type { AppEvolu } from "../../../evolu/store";
import { normalizeCardSize } from "../cards/card-spec";
import { useCover } from "../cards/use-cover";
import { usePageMetadataState } from "../cards/use-page-metadata";
import {
  addTagByName,
  autoTitleTarget,
  commitAdd,
  commitAspect,
  commitCardSize,
  commitField,
  displayTagsOf,
  excludedOf,
  findDuplicateBookmark,
  isValidUrl,
  normalizeInputUrl,
  toggleTag,
} from "./commits";
import type {
  DuplicateCandidateRow,
  NodeRow,
  NodeTagRow,
  TagNameRow,
  TreeRow,
} from "./commits";

const useClipboardUrlOffer = (enabled: boolean): string | null => {
  const [offer, setOffer] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || typeof navigator === "undefined") {
      return;
    }
    let cancelled = false;
    const readClipboard = async (): Promise<void> => {
      try {
        const raw = await navigator.clipboard?.readText();
        if (cancelled || typeof raw !== "string") {
          return;
        }
        const normalized = normalizeInputUrl(raw);
        if (isValidUrl(normalized)) {
          setOffer(normalized);
        }
      } catch {
        // Clipboard permission unavailable or denied — skip silently.
      }
    };
    void readClipboard();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return offer;
};

const useAutoFieldFill = (args: {
  readonly auto: boolean;
  readonly current: string;
  readonly fetched: string | null;
  readonly isEdit: boolean;
  readonly setAuto: (next: boolean) => void;
  readonly setValue: (next: string) => void;
}): void => {
  const { auto, current, fetched, isEdit, setAuto, setValue } = args;
  useEffect(() => {
    const target = autoTitleTarget({ auto, current, fetched, isEdit });
    if (target !== null) {
      setAuto(true);
      setValue(target);
    }
  }, [auto, current, fetched, isEdit, setAuto, setValue]);
};

const useAddEnterShortcut = (
  enabled: boolean,
  blocked: boolean,
  onSubmit: () => void
): void => {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key === "Enter" &&
        !blocked
      ) {
        event.preventDefault();
        onSubmit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [blocked, enabled, onSubmit]);
};

const useCopyFeedback = () => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    []
  );
  const copy = useCallback((text: string): void => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
    }, 1500);
  }, []);
  return { copied, copy };
};

const useSheetTags = (args: {
  readonly allNames: readonly TagNameRow[];
  readonly evolu: AppEvolu;
  readonly isEdit: boolean;
  readonly mode: "add" | "edit";
  readonly nodeId: string | null;
  readonly nodeTagRows: readonly NodeTagRow[];
}) => {
  const { allNames, evolu, isEdit, mode, nodeId, nodeTagRows } = args;
  const [error, setError] = useState<string | null>(null);
  const [pendingTags, setPendingTags] = useState<string[]>([]);

  const availableTagNames = useMemo(
    () =>
      allNames
        .filter((row) => row.deletedAt === null && (row.name ?? "") !== "")
        .map((row) => row.name ?? "")
        .toSorted((a, b) => a.localeCompare(b)),
    [allNames]
  );

  const handleAddTag = (rawName: string): boolean =>
    addTagByName({
      allNames,
      evolu,
      mode,
      nodeId,
      nodeTagRows,
      onError: setError,
      onPendingAdd: (name) => {
        setPendingTags((previous) =>
          previous.some((item) => item.toLowerCase() === name.toLowerCase())
            ? previous
            : [...previous, name]
        );
      },
      onReset: () => {
        setError(null);
      },
      onToggle: (tagId) => {
        toggleTag(evolu, nodeTagRows, nodeId ?? "", tagId);
      },
      pendingTags,
      rawName,
    });

  const handleRemoveTag = (label: string): void => {
    if (isEdit) {
      const match = nodeTagRows.find(
        (row) => row.name === label && row.removedAt === null
      );
      if (match !== undefined) {
        toggleTag(evolu, nodeTagRows, nodeId ?? "", match.tagId ?? "");
      }
      return;
    }
    setPendingTags((previous) =>
      previous.filter((name) => name.toLowerCase() !== label.toLowerCase())
    );
  };

  return {
    availableTagNames,
    displayTags: displayTagsOf({ edit: isEdit, nodeTagRows, pendingTags }),
    error,
    handleAddTag,
    handleRemoveTag,
    pendingTags,
    setError,
    setPendingTags,
  };
};

const deriveSheetFlags = (args: {
  readonly clipboardDismissed: boolean;
  readonly description: string;
  readonly effectiveUrl: string | null;
  readonly isEdit: boolean;
  readonly metadataLoading: boolean;
  readonly nodeFavoritedAt: string | null;
  readonly addFavorited: boolean;
  readonly normalizedUrl: string;
  readonly pendingTagsCount: number;
  readonly savedAnotherBanner: boolean;
  readonly title: string;
  readonly url: string;
  readonly urlTouched: boolean;
}) => {
  const trimmedUrl = args.url.trim();
  const hasDraftText = [args.url, args.title, args.description].some(
    (field) => field.trim() !== ""
  );
  return {
    canAdd: args.title.trim() !== "" && args.effectiveUrl !== null,
    dirtyDraft: !args.isEdit && (hasDraftText || args.pendingTagsCount > 0),
    isFavorited: args.isEdit
      ? args.nodeFavoritedAt !== null
      : args.addFavorited,
    metadataLoading: args.effectiveUrl !== null && args.metadataLoading,
    savedAnother: args.savedAnotherBanner && trimmedUrl === "",
    showClipboardOffer:
      !args.isEdit && !args.clipboardDismissed && trimmedUrl === "",
    showSchemeHint:
      !args.isEdit &&
      trimmedUrl !== "" &&
      args.normalizedUrl !== trimmedUrl &&
      args.effectiveUrl !== null,
    urlInvalid:
      args.urlTouched && trimmedUrl !== "" && args.effectiveUrl === null,
  };
};

const useSheetActions = (args: {
  readonly aspect: NodeAspectValue | null;
  readonly cardSize: NodeSizeValue | null;
  readonly collectionId: string | null;
  readonly copy: (text: string) => void;
  readonly description: string;
  readonly effectiveUrl: string | null;
  readonly evolu: AppEvolu;
  readonly isEdit: boolean;
  readonly isFavorited: boolean;
  readonly node: NodeRow | null;
  readonly onCreateCollection?: (
    parentId: string | null,
    title: string
  ) => string;
  readonly onMove: (nodeId: string, collectionId: string | null) => void;
  readonly onToggleFavorite?: (nodeId: string, next: boolean) => void;
  readonly setAddFavorited: (updater: (previous: boolean) => boolean) => void;
  readonly setAspect: (next: NodeAspectValue | null) => void;
  readonly setCardSize: (next: NodeSizeValue | null) => void;
  readonly setCollectionId: (next: string | null) => void;
  readonly url: string;
}) => {
  const {
    aspect,
    cardSize,
    collectionId,
    copy,
    description,
    effectiveUrl,
    evolu,
    isEdit,
    isFavorited,
    node,
    onCreateCollection,
    onMove,
    onToggleFavorite,
    setAddFavorited,
    setAspect,
    setCardSize,
    setCollectionId,
    url,
  } = args;

  const handlePickCollection = (picked: string | null): void => {
    if (isEdit && node !== null) {
      onMove(node.id, picked);
    }
    setCollectionId(picked);
  };

  return {
    aspectValue: isEdit && node !== null ? node.aspect : aspect,
    cardSizeValue:
      isEdit && node !== null ? normalizeCardSize(node.cardSize) : cardSize,
    collectionId,
    handleCopy: () => {
      copy(effectiveUrl ?? url.trim());
    },
    handleCreateCollection:
      onCreateCollection === undefined
        ? undefined
        : (newTitle: string): void => {
            handlePickCollection(onCreateCollection(null, newTitle));
          },
    handleOpen: () => {
      const target = effectiveUrl ?? url.trim();
      if (isValidUrl(target)) {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    },
    handlePickAspect: (picked: NodeAspectValue | null): void => {
      if (isEdit && node !== null) {
        commitAspect(evolu, node.id, picked);
      } else {
        setAspect(picked);
      }
    },
    handlePickCardSize: (picked: NodeSizeValue | null): void => {
      if (isEdit && node !== null) {
        commitCardSize(evolu, node.id, picked);
      } else {
        setCardSize(picked);
      }
    },
    handlePickCollection,
    handleToggleFavorite: () => {
      if (isEdit && node !== null) {
        onToggleFavorite?.(node.id, !isFavorited);
      } else {
        setAddFavorited((previous) => !previous);
      }
    },
    targetUrl: effectiveUrl ?? url.trim(),
    trimmedDescription: description,
  };
};

const useAddCommit = (args: {
  readonly addFavorited: boolean;
  readonly allNames: readonly TagNameRow[];
  readonly aspect: NodeAspectValue | null;
  readonly canAdd: boolean;
  readonly cardSize: NodeSizeValue | null;
  readonly collectionId: string | null;
  readonly coverHeight: number | null;
  readonly coverWidth: number | null;
  readonly description: string;
  readonly evolu: AppEvolu;
  readonly onAdded?: (nodeId: string) => void;
  readonly onClose: () => void;
  readonly pendingTags: readonly string[];
  readonly resetFields: () => void;
  readonly setUrlTouched: (next: boolean) => void;
  readonly title: string;
  readonly url: string;
}) => {
  const {
    addFavorited,
    allNames,
    aspect,
    canAdd,
    cardSize,
    collectionId,
    coverHeight,
    coverWidth,
    description,
    evolu,
    onAdded,
    onClose,
    pendingTags,
    resetFields,
    setUrlTouched,
    title,
    url,
  } = args;

  const submitAdd = useCallback(
    (keepOpen: boolean): void => {
      if (!canAdd) {
        setUrlTouched(true);
        return;
      }
      const createdId = commitAdd({
        allNames,
        aspect,
        cardSize,
        collectionId,
        coverHeight,
        coverWidth,
        description,
        evolu,
        favorited: addFavorited,
        onAdded,
        // Keep open on "Add & another" — handled by resetting fields below.
        // oxlint-disable-next-line no-empty-function -- intentional no-op
        onClose: keepOpen ? () => {} : onClose,
        pendingTags,
        title,
        url,
      });
      if (createdId !== null && keepOpen) {
        resetFields();
      }
    },
    [
      addFavorited,
      allNames,
      aspect,
      canAdd,
      cardSize,
      collectionId,
      coverHeight,
      coverWidth,
      description,
      evolu,
      onAdded,
      onClose,
      pendingTags,
      resetFields,
      setUrlTouched,
      title,
      url,
    ]
  );

  const submitSingle = useCallback((): void => {
    submitAdd(false);
  }, [submitAdd]);

  return { submitAdd, submitSingle };
};

const initialAspectOf = (node: NodeRow | null): NodeAspectValue | null =>
  (node?.aspect as NodeAspectValue | null | undefined) ?? null;

const initNodeFields = (
  node: NodeRow | null,
  currentCollectionId: string | null
) => ({
  aspect: initialAspectOf(node),
  cardSize: normalizeCardSize(node?.cardSize),
  collectionId: node?.parentId ?? currentCollectionId,
  description: node?.description ?? "",
  favoritedAt: node?.favoritedAt ?? null,
  nodeId: node?.id ?? null,
  title: node?.title ?? "",
  url: node?.url ?? "",
});

export interface UseSheetStateArgs {
  readonly allBookmarkRows: readonly DuplicateCandidateRow[];
  readonly allNames: readonly TagNameRow[];
  readonly currentCollectionId: string | null;
  readonly mode: "add" | "edit";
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
  readonly onToggleFavorite?: (nodeId: string, next: boolean) => void;
  readonly treeRows: readonly TreeRow[];
}

export const useSheetState = (args: UseSheetStateArgs) => {
  const {
    allBookmarkRows,
    allNames,
    currentCollectionId,
    mode,
    node,
    nodeTagRows,
    onAdded,
    onClose,
    onCommitEdit,
    onCreateCollection,
    onMove,
    onToggleFavorite,
    treeRows,
  } = args;

  const evolu = useEvolu();
  const isEdit = mode === "edit";
  const initial = initNodeFields(node, currentCollectionId);
  const [collectionId, setCollectionId] = useState<string | null>(
    initial.collectionId
  );
  const [title, setTitle] = useState(initial.title);
  const [url, setUrl] = useState(initial.url);
  const [description, setDescription] = useState(initial.description);
  const [aspect, setAspect] = useState<NodeAspectValue | null>(initial.aspect);
  const [cardSize, setCardSize] = useState<NodeSizeValue | null>(
    initial.cardSize
  );
  const [addFavorited, setAddFavorited] = useState(false);
  const [autoTitle, setAutoTitle] = useState(false);
  const [autoDescription, setAutoDescription] = useState(false);
  const [urlTouched, setUrlTouched] = useState(false);
  const [clipboardDismissed, setClipboardDismissed] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [savedAnotherBanner, setSavedAnotherBanner] = useState(false);

  const { copied, copy } = useCopyFeedback();
  const clipboardOffer = useClipboardUrlOffer(!isEdit);
  const tags = useSheetTags({
    allNames,
    evolu,
    isEdit,
    mode,
    nodeId: initial.nodeId,
    nodeTagRows,
  });

  const normalizedUrl = useMemo(() => normalizeInputUrl(url), [url]);
  const effectiveUrl = isValidUrl(normalizedUrl) ? normalizedUrl : null;
  const metadataState = usePageMetadataState(effectiveUrl);
  const metadata: PageMetadata | null = metadataState.value;
  const cover = useCover(effectiveUrl);

  useAutoFieldFill({
    auto: autoTitle,
    current: title,
    fetched: metadata?.title ?? null,
    isEdit,
    setAuto: setAutoTitle,
    setValue: setTitle,
  });
  useAutoFieldFill({
    auto: autoDescription,
    current: description,
    fetched: metadata?.description ?? null,
    isEdit,
    setAuto: setAutoDescription,
    setValue: setDescription,
  });

  const duplicateMatch = useMemo(
    () =>
      isEdit ? null : findDuplicateBookmark(effectiveUrl, allBookmarkRows),
    [allBookmarkRows, effectiveUrl, isEdit]
  );

  const flags = deriveSheetFlags({
    addFavorited,
    clipboardDismissed,
    description,
    effectiveUrl,
    isEdit,
    metadataLoading: metadataState.loading,
    nodeFavoritedAt: initial.favoritedAt,
    normalizedUrl,
    pendingTagsCount: tags.pendingTags.length,
    savedAnotherBanner,
    title,
    url,
    urlTouched,
  });

  const requestClose = useCallback((): void => {
    if (flags.dirtyDraft) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  }, [flags.dirtyDraft, onClose]);

  const commitFieldHere = (): void => {
    commitField({ description, node, onCommit: onCommitEdit, title, url });
  };

  const handleUrlBlur = (): void => {
    if (url.trim() !== "") {
      setUrlTouched(true);
    }
    if (effectiveUrl !== null && normalizedUrl !== url.trim()) {
      setUrl(effectiveUrl);
    }
    if (isEdit) {
      commitFieldHere();
    }
  };

  const resetAddFields = useCallback((): void => {
    setUrl("");
    setTitle("");
    setDescription("");
    tags.setPendingTags([]);
    setAddFavorited(false);
    setAspect(null);
    setCardSize(null);
    setAutoTitle(false);
    setAutoDescription(false);
    setUrlTouched(false);
    tags.setError(null);
    setSavedAnotherBanner(true);
    window.setTimeout(() => {
      document
        .querySelector<HTMLInputElement>(
          '[data-slot="sheet-shell"] [data-slot="text-field"]'
        )
        ?.focus();
    }, 0);
  }, [tags]);

  const { submitAdd, submitSingle } = useAddCommit({
    addFavorited,
    allNames,
    aspect,
    canAdd: flags.canAdd,
    cardSize,
    collectionId,
    coverHeight: cover?.height ?? null,
    coverWidth: cover?.width ?? null,
    description,
    evolu,
    onAdded,
    onClose,
    pendingTags: tags.pendingTags,
    resetFields: resetAddFields,
    setUrlTouched,
    title,
    url,
  });

  useAddEnterShortcut(!isEdit, discardConfirmOpen, submitSingle);

  const sheetActions = useSheetActions({
    aspect,
    cardSize,
    collectionId,
    copy,
    description,
    effectiveUrl,
    evolu,
    isEdit,
    isFavorited: flags.isFavorited,
    node,
    onCreateCollection,
    onMove,
    onToggleFavorite,
    setAddFavorited,
    setAspect,
    setCardSize,
    setCollectionId,
    url,
  });

  return {
    ...flags,
    ...sheetActions,
    autoDescription,
    autoTitle,
    availableTagNames: tags.availableTagNames,
    clipboardOffer,
    commitFieldHere,
    copied,
    coverRef: cover?.ref ?? null,
    description,
    discardConfirmOpen,
    displayTags: tags.displayTags,
    duplicateMatch,
    effectiveUrl,
    error: tags.error,
    excluded: excludedOf(isEdit, initial.nodeId, treeRows),
    handleAddTag: tags.handleAddTag,
    handleRemoveTag: tags.handleRemoveTag,
    handleUrlBlur,
    isEdit,
    metadata,
    requestClose,
    setAutoDescription,
    setAutoTitle,
    setClipboardDismissed,
    setDescription,
    setDiscardConfirmOpen,
    setError: tags.setError,
    setSavedAnotherBanner,
    setTitle,
    setUrl,
    setUrlTouched,
    submitAdd,
    submitSingle,
    title,
    url,
  };
};
