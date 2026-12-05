// Context menu kit over Base UI's ContextMenu: one root per surface. The
// trigger wraps the whole surface and `targetOf` maps the right-clicked
// element to a menu target, so a list of rows shares a single menu instead of
// mounting one root per row.
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import type { MouseEvent, ReactNode } from "react";

import { menuVariants } from "./menu-kit";

export interface ContextMenuFrameProps<T> {
  readonly children: ReactNode;
  /** Menu body for the captured target. */
  readonly menu: (target: T) => ReactNode;
  /** Props for the trigger element that wraps the surface (class, role,
   * accessible name, …). */
  readonly triggerProps?: Omit<
    ContextMenu.Trigger.Props,
    "children" | "onContextMenu"
  >;
  /** Maps the right-clicked element to a menu target; null means no menu. */
  readonly targetOf: (element: Element) => T | null;
}

/** Lets a menu item ask the frame to leave focus where the item puts it. */
const HoldFocusContext = createContext<() => void>(() => {
  // Outside a frame there is no focus hand-off to request.
});

export const ContextMenuFrame = <T,>({
  children,
  menu,
  targetOf,
  triggerProps,
}: ContextMenuFrameProps<T>) => {
  const [target, setTarget] = useState<T | null>(null);
  // Base UI's own contextmenu handler runs on the same element and opens the
  // menu inside that event, before React re-renders: the open decision has to
  // read the ref, not state.
  const pendingRef = useRef<T | null>(null);
  const capture = (event: MouseEvent<HTMLDivElement>): void => {
    pendingRef.current = targetOf(event.target as Element);
  };
  // Base UI returns focus to the trigger on close. An item that mounts its own
  // field (an inline rename form) must keep that focus, so it flags the hand-off
  // here; the flag is consumed by the next close.
  const holdFocusRef = useRef(false);
  const holdFocus = useCallback((): void => {
    holdFocusRef.current = true;
  }, []);
  return (
    <ContextMenu.Root
      onOpenChange={(open, details) => {
        if (!open) {
          return;
        }
        if (pendingRef.current === null) {
          // Nothing under the cursor: swallow the click without a popup.
          details.cancel();
          return;
        }
        setTarget(pendingRef.current);
      }}
    >
      <ContextMenu.Trigger {...triggerProps} onContextMenu={capture}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner>
          <ContextMenu.Popup
            className={menuVariants().popup()}
            data-slot="menu-popup"
            finalFocus={() => {
              const hold = holdFocusRef.current;
              holdFocusRef.current = false;
              return !hold;
            }}
          >
            {target === null ? null : (
              <HoldFocusContext value={holdFocus}>
                {menu(target)}
              </HoldFocusContext>
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
};

export interface MenuItemSpec {
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly icon?: ReactNode;
  /** The action focuses its own field (e.g. an inline form). */
  readonly keepFocus?: boolean;
  readonly label: string;
  readonly onSelect: () => void;
}

/** One menu row: optional leading icon, label, optional trailing hint. */
export const MenuItem = ({
  danger,
  disabled,
  hint,
  icon,
  keepFocus = false,
  label,
  onSelect,
}: MenuItemSpec) => {
  const holdFocus = useContext(HoldFocusContext);
  const styles = menuVariants({ danger: danger === true });
  return (
    <ContextMenu.Item
      className={styles.item()}
      disabled={disabled}
      onClick={() => {
        if (keepFocus) {
          holdFocus();
        }
        onSelect();
      }}
    >
      {icon === undefined ? null : (
        <span aria-hidden className={styles.icon()}>
          {icon}
        </span>
      )}
      <span className="flex-1 truncate">{label}</span>
      {hint === undefined ? null : (
        <span className={styles.hint()}>{hint}</span>
      )}
    </ContextMenu.Item>
  );
};
