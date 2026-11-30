// The app's only button — mirrors the Doop `Button` component (cqqh07bgtq):
// variant accent|ink|ghost|soft|danger × shape rounded|pill × size sm|md|lg|xl.
// Visuals live in the .btn rules in index.css so the two stay in lockstep.
import { motion } from "motion/react";
import type { MouseEventHandler, ReactNode, Ref } from "react";

import { PRESS_SPRING } from "./motion";

export type ButtonVariant = "accent" | "ink" | "ghost" | "soft" | "danger";
export type ButtonShape = "rounded" | "pill";
export type ButtonSize = "sm" | "md" | "lg" | "xl";

interface ButtonProps {
  readonly autoFocus?: boolean;
  readonly children: ReactNode;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly onClick?: MouseEventHandler<HTMLButtonElement>;
  readonly ref?: Ref<HTMLButtonElement>;
  readonly shape?: ButtonShape;
  readonly size?: ButtonSize;
  readonly trailing?: ReactNode;
  readonly type?: "button" | "submit";
  readonly variant?: ButtonVariant;
}

export const Button = ({
  autoFocus,
  children,
  className,
  disabled = false,
  icon,
  onClick,
  ref,
  shape = "rounded",
  size = "lg",
  trailing,
  type = "button",
  variant = "accent",
}: ButtonProps) => (
  <motion.button
    autoFocus={autoFocus}
    className={
      className === undefined
        ? "btn app-no-drag"
        : `btn app-no-drag ${className}`
    }
    data-shape={shape}
    data-size={size}
    data-variant={variant}
    disabled={disabled}
    onClick={onClick}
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
