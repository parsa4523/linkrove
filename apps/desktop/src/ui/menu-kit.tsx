// Menu kit over Base UI: trigger + positioned popup + items with real
// keyboard navigation, focus management and typeahead — replacing the
// hand-rolled outside-click dropdowns.
import { Menu } from "@base-ui/react/menu";
import { Check } from "lucide-react";
import { tv } from "tailwind-variants";

export const menuVariants = tv({
  defaultVariants: {
    danger: false,
    selected: false,
  },
  slots: {
    check:
      "text-accent-deep inline-flex w-3.5 flex-none items-center justify-center",
    hint: "text-ink-faint ml-auto pl-4.5 text-xs",
    icon: "text-ink-faint group-hover:text-ink group-data-highlighted:text-ink inline-flex w-3.5 flex-none items-center justify-center",
    item: "group text-ink-2 hover:bg-sunk hover:text-ink data-highlighted:bg-sunk data-highlighted:text-ink data-checked:text-accent-deep flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.75 text-left data-checked:font-medium data-disabled:cursor-default data-disabled:opacity-45",
    label:
      "text-ink-faint px-2.5 pt-1.5 pb-1 text-xs leading-tight font-medium tracking-wider uppercase",
    popup:
      "border-line bg-surface text-ink-2 shadow-float z-60 min-w-45 rounded-md border p-1.5 font-sans text-sm leading-snug",
    separator: "bg-line mx-1 my-1.5 h-px",
    trigger:
      "border-line bg-surface text-ink-2 hover:bg-sunk data-popup-open:border-accent/30 data-popup-open:bg-accent-soft data-popup-open:text-accent-deep inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 font-sans text-sm leading-none font-medium",
  },
  variants: {
    danger: {
      false: {},
      true: {
        icon: "text-danger group-hover:text-danger group-data-highlighted:text-danger",
        item: "text-danger hover:bg-danger/12 hover:text-danger data-highlighted:bg-danger/12 data-highlighted:text-danger",
      },
    },
    selected: {
      false: {},
      true: {
        item: "text-accent-deep font-medium",
      },
    },
  },
});

export interface MenuKitItem {
  readonly disabled?: boolean;
  readonly id: string;
  readonly label: string;
}

interface MenuKitProps {
  readonly items: readonly MenuKitItem[];
  readonly label: string;
  readonly onSelect: (id: string) => void;
  readonly selectedId?: string;
  readonly triggerClassName?: string;
  readonly triggerLabel: string;
}

/** Small anchored dropdown: trigger label + checkmarked selected item. */
export const MenuKit = ({
  items,
  label,
  onSelect,
  selectedId,
  triggerClassName,
  triggerLabel,
}: MenuKitProps) => {
  const styles = menuVariants();
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={label}
        className={styles.trigger({ className: triggerClassName })}
      >
        {triggerLabel}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" side="bottom" sideOffset={6}>
          <Menu.Popup className={styles.popup()} data-slot="menu-popup">
            {items.map((item) => {
              const selected = item.id === selectedId;
              return (
                <Menu.Item
                  className={styles.item({ selected })}
                  disabled={item.disabled}
                  key={item.id}
                  onClick={() => {
                    onSelect(item.id);
                  }}
                >
                  {selected ? (
                    <Check className="size-3 flex-none" strokeWidth={2.4} />
                  ) : null}
                  {item.label}
                </Menu.Item>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
};
