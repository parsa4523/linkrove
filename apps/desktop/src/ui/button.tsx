// The app's only button — mirrors the Doop `Button` component (cqqh07bgtq):
// variant accent|ink|ghost|soft|danger × shape rounded|pill × size sm|md|lg|xl.
// Visuals live in the .btn rules in index.css so the two stay in lockstep.
import type { ReactNode } from "react";

export type ButtonVariant = "accent" | "ink" | "ghost" | "soft" | "danger";
export type ButtonShape = "rounded" | "pill";
export type ButtonSize = "sm" | "md" | "lg" | "xl";

interface ButtonProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly icon?: ReactNode;
  readonly onClick?: () => void;
  readonly shape?: ButtonShape;
  readonly size?: ButtonSize;
  readonly trailing?: ReactNode;
  readonly type?: "button" | "submit";
  readonly variant?: ButtonVariant;
}

export const Button = ({
  children,
  className,
  disabled = false,
  icon,
  onClick,
  shape = "rounded",
  size = "lg",
  trailing,
  type = "button",
  variant = "accent",
}: ButtonProps) => (
  <button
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
    type={type}
  >
    {icon}
    <span>{children}</span>
    {trailing}
  </button>
);
