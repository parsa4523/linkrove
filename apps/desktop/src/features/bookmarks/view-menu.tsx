import { Menu } from "@base-ui/react/menu";
import {
  Check,
  LayoutGrid,
  SlidersHorizontal,
  TextAlignJustify,
} from "lucide-react";
import { tv } from "tailwind-variants";

// View menu — one trigger for everything about how the wall is drawn:
// layout (grid/list), card density and sort order. A real menu (radio +
// checkbox items) rather than a row of toolbar pills.
import type { GridDensity } from "../../lib/ui-prefs";
import { menuVariants } from "../../ui/menu-kit";
import type { SortMode } from "./sort-rows";

export const toolbarIconVariants = tv({
  base: "app-no-drag text-ink-2 hover:bg-sunk hover:text-ink data-popup-open:bg-sunk data-popup-open:text-ink data-on:bg-sunk data-on:text-ink inline-flex size-8.5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent transition-colors duration-120 ease-out",
  defaultVariants: {
    active: false,
  },
  variants: {
    active: {
      false: "",
      true: "bg-accent-soft text-accent-deep",
    },
  },
});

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
}: ViewMenuProps) => {
  const styles = menuVariants();
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="View options"
        className={toolbarIconVariants()}
        data-on={
          viewMode === "list" || gridDensity === "compact" ? "" : undefined
        }
      >
        <SlidersHorizontal className="size-4" strokeWidth={1.8} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" side="bottom" sideOffset={6}>
          <Menu.Popup className={styles.popup()} data-slot="menu-popup">
            <Menu.RadioGroup
              onValueChange={(mode) => {
                onViewMode(mode as "grid" | "list");
              }}
              value={viewMode}
            >
              <Menu.GroupLabel className={styles.label()}>
                Layout
              </Menu.GroupLabel>
              <Menu.RadioItem
                className={styles.item()}
                closeOnClick
                value="grid"
              >
                <span className={styles.check()}>
                  <Menu.RadioItemIndicator>
                    <Check className="size-3.5" strokeWidth={2} />
                  </Menu.RadioItemIndicator>
                </span>
                <LayoutGrid className="size-4" strokeWidth={1.8} />
                Grid
              </Menu.RadioItem>
              <Menu.RadioItem
                className={styles.item()}
                closeOnClick
                value="list"
              >
                <span className={styles.check()}>
                  <Menu.RadioItemIndicator>
                    <Check className="size-3.5" strokeWidth={2} />
                  </Menu.RadioItemIndicator>
                </span>
                <TextAlignJustify className="size-4" strokeWidth={1.8} />
                List
              </Menu.RadioItem>
            </Menu.RadioGroup>
            {viewMode === "grid" ? (
              <Menu.CheckboxItem
                checked={gridDensity === "compact"}
                className={styles.item()}
                onCheckedChange={(checked) => {
                  onGridDensity(checked ? "compact" : "dynamic");
                }}
              >
                <span className={styles.check()}>
                  <Menu.CheckboxItemIndicator>
                    <Check className="size-3.5" strokeWidth={2} />
                  </Menu.CheckboxItemIndicator>
                </span>
                Compact cards
              </Menu.CheckboxItem>
            ) : null}
            <Menu.Separator className={styles.separator()} />
            <Menu.RadioGroup
              onValueChange={(mode) => {
                onSortMode(mode as SortMode);
              }}
              value={sortMode}
            >
              <Menu.GroupLabel className={styles.label()}>
                Sort by
              </Menu.GroupLabel>
              {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
                <Menu.RadioItem
                  className={styles.item()}
                  closeOnClick
                  key={mode}
                  value={mode}
                >
                  <span className={styles.check()}>
                    <Menu.RadioItemIndicator>
                      <Check className="size-3.5" strokeWidth={2} />
                    </Menu.RadioItemIndicator>
                  </span>
                  {SORT_LABELS[mode]}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
};
