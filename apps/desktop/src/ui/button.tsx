// The app's only button — mirrors the Doop `Button` component (cqqh07bgtq):
// variant accent|ink|ghost|soft|danger × shape rounded|pill × size sm|md|lg|xl.
import { motion } from "motion/react";
import type { HTMLMotionProps } from "motion/react";
import type { ReactNode, Ref } from "react";
import { tv } from "tailwind-variants";
import type { VariantProps } from "tailwind-variants";

import { PRESS_SPRING } from "./motion";

export const buttonVariants = tv({
  base: [
    "app-no-drag",
    "inline-flex cursor-pointer items-center justify-center gap-1.5 border-0",
    "font-sans text-sm leading-none font-medium",
    "transition-all duration-150 ease-out",
    "disabled:pointer-events-none disabled:cursor-default disabled:opacity-40 disabled:saturate-40",
    "[&>svg]:size-3.5 [&>svg]:shrink-0",
  ],
  defaultVariants: {
    shape: "rounded",
    size: "lg",
    variant: "accent",
  },
  variants: {
    shape: {
      pill: "rounded-pill",
      rounded: "rounded-sm",
    },
    size: {
      lg: "h-9 px-4 text-sm font-semibold",
      md: "px-4 py-2 text-sm",
      sm: "px-3 py-1.5 text-xs",
      xl: "text-md h-12 w-full rounded-md font-semibold",
    },
    variant: {
      accent:
        "bg-accent text-on-accent hover:brightness-108 active:brightness-95",
      danger:
        "bg-danger text-on-danger hover:brightness-108 active:brightness-95",
      ghost:
        "bg-accent-soft text-accent-deep shadow-none hover:brightness-95 active:brightness-90",
      ink: "bg-ink text-on-ink hover:brightness-108 active:brightness-95",
      soft: "border-line bg-surface text-ink hover:bg-surface-muted border shadow-none",
    },
  },
});

type ButtonVariants = VariantProps<typeof buttonVariants>;

export type ButtonVariant = NonNullable<ButtonVariants["variant"]>;
export type ButtonShape = NonNullable<ButtonVariants["shape"]>;
export type ButtonSize = NonNullable<ButtonVariants["size"]>;

type NativeButtonProps = Omit<
  React.ComponentPropsWithoutRef<"button">,
  "children" | "className" | "type"
>;

interface ButtonProps extends NativeButtonProps, ButtonVariants {
  readonly children: ReactNode;
  readonly className?: string;
  readonly icon?: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
  readonly trailing?: ReactNode;
  readonly type?: "button" | "submit";
}

export const Button = ({
  children,
  className,
  disabled = false,
  icon,
  ref,
  shape,
  size,
  trailing,
  type = "button",
  variant,
  ...rest
}: ButtonProps) => (
  <motion.button
    {...(rest as HTMLMotionProps<"button">)}
    className={buttonVariants({ className, shape, size, variant })}
    disabled={disabled}
    ref={ref}
    transition={PRESS_SPRING}
    type={type}
    whileTap={{ scale: 0.97, y: 1 }}
  >
    {icon}
    <span>{children}</span>
    {trailing}
  </motion.button>
);
