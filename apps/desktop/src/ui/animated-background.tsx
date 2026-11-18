// AnimatedBackground: a sliding highlight pill shared across the children of
// one list (Motion Primitives copy-in, adapted for this repo). The pill is a
// Motion shared-layout element (layoutId), so it morphs between rows instead
// of fading. Call sites pass -z-10 in className so the pill paints under the
// rows' own opaque fills (active/drop states) but above the page background:
// rows are position:relative without a stacking context, so a negative-z
// child falls to the ambient stacking context and paints below them.
import { AnimatePresence, motion } from "motion/react";
import type { Transition } from "motion/react";
import { Children, cloneElement, useEffect, useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";

/** Props AnimatedBackground injects onto each child element via cloneElement. */
interface AnimatedBackgroundChild {
  readonly children?: ReactNode;
  readonly "data-checked"?: string;
  readonly "data-id"?: string;
  readonly className?: string;
  readonly onClick?: (event: never) => void;
  readonly onMouseEnter?: (event: never) => void;
  readonly onMouseLeave?: (event: never) => void;
}

export interface AnimatedBackgroundProps {
  readonly children:
    | ReactElement<AnimatedBackgroundChild>
    | ReactElement<AnimatedBackgroundChild>[];
  readonly className?: string;
  readonly defaultValue?: string;
  readonly enableHover?: boolean;
  readonly onValueChange?: (newActiveId: string | null) => void;
  readonly transition?: Transition;
}

export const AnimatedBackground = ({
  children,
  className,
  defaultValue,
  enableHover = false,
  onValueChange,
  transition,
}: AnimatedBackgroundProps) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const uniqueId = useId();

  const handleSetActiveId = (id: string | null): void => {
    setActiveId(id);
    if (onValueChange) {
      onValueChange(id);
    }
  };

  useEffect(() => {
    if (defaultValue !== undefined) {
      setActiveId(defaultValue);
    }
  }, [defaultValue]);

  return Children.map(
    children,
    (child: ReactElement<AnimatedBackgroundChild>, index) => {
      const id = child.props["data-id"] ?? null;

      const interactionProps = enableHover
        ? {
            onMouseEnter: () => {
              handleSetActiveId(id);
            },
            onMouseLeave: () => {
              handleSetActiveId(null);
            },
          }
        : {
            onClick: () => {
              handleSetActiveId(id);
            },
          };

      return cloneElement(
        child,
        {
          className: child.props.className
            ? `relative ${child.props.className}`
            : "relative",
          "data-checked": activeId === id ? "true" : "false",
          key: child.key ?? index,
          ...interactionProps,
        },
        <>
          <AnimatePresence initial={false}>
            {activeId === id && (
              <motion.div
                animate={{ opacity: 1 }}
                className={
                  className
                    ? `absolute inset-0 ${className}`
                    : "absolute inset-0"
                }
                exit={{ opacity: 0 }}
                initial={{ opacity: defaultValue ? 1 : 0 }}
                layoutId={`background-${uniqueId}`}
                transition={transition}
              />
            )}
          </AnimatePresence>
          <div className="z-10">{child.props.children}</div>
        </>
      );
    }
  );
};
