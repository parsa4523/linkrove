import { Menu } from "@base-ui/react/menu";
import {
  Check,
  LayoutGrid,
  SlidersHorizontal,
  TextAlignJustify,
} from "lucide-react";

// View menu — one trigger for everything about how the wall is drawn:
// layout (grid/list), card density and sort order. A real menu (radio +
// checkbox items) rather than a row of toolbar pills.
import type { GridDensity } from "../../lib/ui-prefs";
import type { SortMode } from "./sort-rows";

const SORT_LABELS: Record<SortMode, string> = {
  added: "Recently added",
  title: "Title",
  url: "URL",
};

interface ViewMenuProps {
  readonly gridDensity: GridDensity;
  readonly onGridDensity: (density: GridDensity) => void;
  readonly onSortMode: (mode: SortMode) => void;
  readonly onViewMode: (mode: "grid" | "list") => void;
  readonly sortMode: SortMode;
  readonly viewMode: "grid" | "list";
}

export const ViewMenu = ({
  gridDensity,
  onGridDensity,
  onSortMode,
  onViewMode,
  sortMode,
  viewMode,
}: ViewMenuProps) => (
  <Menu.Root>
    <Menu.Trigger
      aria-label="View options"
      className="tbar-icon app-no-drag"
      data-on={
        viewMode === "list" || gridDensity === "compact" ? "" : undefined
      }
    >
      <SlidersHorizontal className="size-4" strokeWidth={1.8} />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner align="end" side="bottom" sideOffset={6}>
        <Menu.Popup className="menu-popup">
          <Menu.RadioGroup
            onValueChange={(mode) => {
              onViewMode(mode as "grid" | "list");
            }}
            value={viewMode}
          >
            <Menu.GroupLabel className="menu-label">Layout</Menu.GroupLabel>
            <Menu.RadioItem className="menu-item" closeOnClick value="grid">
              <LayoutGrid className="size-4" strokeWidth={1.8} />
              Grid
            </Menu.RadioItem>
            <Menu.RadioItem className="menu-item" closeOnClick value="list">
              <TextAlignJustify className="size-4" strokeWidth={1.8} />
              List
            </Menu.RadioItem>
          </Menu.RadioGroup>
          {viewMode === "grid" ? (
            <Menu.CheckboxItem
              checked={gridDensity === "compact"}
              className="menu-item"
              onCheckedChange={(checked) => {
                onGridDensity(checked ? "compact" : "dynamic");
              }}
            >
              <Menu.CheckboxItemIndicator className="menu-check">
                <Check className="size-3.5" strokeWidth={2} />
              </Menu.CheckboxItemIndicator>
              Compact cards
            </Menu.CheckboxItem>
          ) : null}
          <Menu.Separator className="menu-sep" />
          <Menu.RadioGroup
            onValueChange={(mode) => {
              onSortMode(mode as SortMode);
            }}
            value={sortMode}
          >
            <Menu.GroupLabel className="menu-label">Sort by</Menu.GroupLabel>
            {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
              <Menu.RadioItem
                className="menu-item"
                closeOnClick
                key={mode}
                value={mode}
              >
                {SORT_LABELS[mode]}
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
);
