// Menu kit over Base UI: trigger + positioned popup + items with real
// keyboard navigation, focus management and typeahead — replacing the
// hand-rolled outside-click dropdowns. Visuals via .menu classes in
// index.css.
import { Menu } from "@base-ui/react/menu";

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
}: MenuKitProps) => (
  <Menu.Root>
    <Menu.Trigger
      aria-label={label}
      className={`menu-trigger ${triggerClassName ?? ""}`}
    >
      {triggerLabel}
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner align="end" side="bottom" sideOffset={6}>
        <Menu.Popup className="menu-popup">
          {items.map((item) => (
            <Menu.Item
              className={`menu-item${item.id === selectedId ? " is-selected" : ""}`}
              disabled={item.disabled}
              key={item.id}
              onClick={() => {
                onSelect(item.id);
              }}
            >
              {item.label}
            </Menu.Item>
          ))}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
);
