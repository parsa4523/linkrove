// Confirmation dialog specifications for archive, bulk archive, permanent
// delete, and empty archive prompts — extracted so App stays lean.
import type { ReactNode } from "react";

import type { NodeLiteRow } from "../../lib/library";
import { displayDomain } from "../../lib/site-detect";
import { writeSkipArchiveConfirm } from "../../lib/ui-prefs";
import { Favicon } from "../bookmarks/cards/favicon";

export type ConfirmState =
  | { readonly kind: "archive-single"; readonly nodeId: string }
  | { readonly kind: "archive-bulk"; readonly nodeIds: readonly string[] }
  | { readonly kind: "delete-permanent"; readonly nodeId: string }
  | { readonly kind: "empty-archive"; readonly nodeIds: readonly string[] }
  | null;

export interface ConfirmSpec {
  readonly checkboxLabel?: string;
  readonly confirmLabel: string;
  readonly description: string;
  readonly onConfirm: (checkboxChecked: boolean) => void;
  readonly preview?: ReactNode;
  readonly syncTargets?: readonly string[];
  readonly title: string;
  readonly variant: "accent" | "danger";
}

export const shortTitleOf = (title: string): string => {
  const trimmed = title.trim();
  if (trimmed === "") {
    return "Untitled";
  }
  return trimmed.length > 36 ? `${trimmed.slice(0, 35)}…` : trimmed;
};

export const buildConfirmSpec = (args: {
  readonly allRows: readonly NodeLiteRow[];
  readonly collectionNameOf: (collectionId: string | null) => string;
  readonly commitArchiveSelection: (ids: readonly string[]) => void;
  readonly confirmState: ConfirmState;
  readonly executeArchive: (ids: readonly string[]) => void;
  readonly permanentDeleteNodes: (ids: readonly string[]) => void;
  readonly showToast: (spec: { readonly message: string }) => void;
  readonly syncedBrowsersForNodes: (ids: readonly string[]) => string[];
}): ConfirmSpec | null => {
  const {
    allRows,
    collectionNameOf,
    commitArchiveSelection,
    confirmState,
    executeArchive,
    permanentDeleteNodes,
    showToast,
    syncedBrowsersForNodes,
  } = args;
  if (confirmState === null) {
    return null;
  }
  if (confirmState.kind === "archive-single") {
    const targetRow = allRows.find((row) => row.id === confirmState.nodeId);
    const browsers = syncedBrowsersForNodes([confirmState.nodeId]);
    const url = targetRow?.url ?? "";
    const host = url === "" ? "" : displayDomain(url);
    return {
      checkboxLabel: "Don't ask again when archiving single items",
      confirmLabel: "Move to Archive",
      description:
        browsers.length > 0
          ? "Moves this bookmark to Archived and removes it from your connected browser(s). You can restore it anytime."
          : "Moves this bookmark to Archived. You can restore it anytime.",
      onConfirm: (skipNextTime) => {
        if (skipNextTime) {
          writeSkipArchiveConfirm(true);
        }
        executeArchive([confirmState.nodeId]);
      },
      preview:
        targetRow === undefined ? undefined : (
          <div className="border-line bg-sunk flex items-center gap-2.5 rounded-xl border px-3 py-2">
            {url === "" ? null : (
              <Favicon host={host} pageUrl={url} title={targetRow.title} />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-ink truncate text-xs font-semibold">
                {targetRow.title === "" ? "Untitled" : targetRow.title}
              </p>
              <p className="text-ink-3 truncate text-[11px]">
                {[host, collectionNameOf(targetRow.parentId)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </div>
        ),
      syncTargets: browsers,
      title: "Archive this bookmark?",
      variant: "accent",
    };
  }
  if (confirmState.kind === "archive-bulk") {
    const browsers = syncedBrowsersForNodes(confirmState.nodeIds);
    const count = confirmState.nodeIds.length;
    return {
      confirmLabel: `Archive ${String(count)} ${
        count === 1 ? "item" : "items"
      }`,
      description:
        browsers.length > 0
          ? `All ${String(count)} selected items will move to Archived and be removed from connected browsers. You can restore them anytime.`
          : `All ${String(count)} selected items will move to Archived. You can restore them anytime.`,
      onConfirm: () => {
        commitArchiveSelection(confirmState.nodeIds);
      },
      syncTargets: browsers,
      title: `Archive ${String(count)} selected ${
        count === 1 ? "bookmark" : "bookmarks"
      }?`,
      variant: "accent",
    };
  }
  if (confirmState.kind === "delete-permanent") {
    const targetRow = allRows.find((row) => row.id === confirmState.nodeId);
    const title =
      targetRow?.title === undefined || targetRow.title === ""
        ? "this bookmark"
        : `“${shortTitleOf(targetRow.title)}”`;
    return {
      confirmLabel: "Delete permanently",
      description: `${title} will be permanently deleted across synced devices. This action cannot be undone.`,
      onConfirm: () => {
        permanentDeleteNodes([confirmState.nodeId]);
        showToast({ message: `Deleted ${title} permanently` });
      },
      title: "Delete permanently?",
      variant: "danger",
    };
  }
  const count = confirmState.nodeIds.length;
  return {
    confirmLabel: `Delete ${String(count)} ${count === 1 ? "item" : "items"}`,
    description: `All ${String(count)} archived ${
      count === 1 ? "bookmark" : "bookmarks"
    } will be permanently deleted across synced devices. This action cannot be undone.`,
    onConfirm: () => {
      permanentDeleteNodes(confirmState.nodeIds);
      showToast({
        message: `Permanently deleted ${String(count)} archived ${
          count === 1 ? "item" : "items"
        }`,
      });
    },
    title: "Empty archive?",
    variant: "danger",
  };
};
