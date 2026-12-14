// The sheet's sunk text input — mirrors the Doop `TextField` (c29pscq2p0).
import { tv } from "tailwind-variants";

export const textFieldVariants = tv({
  base: "app-no-drag border-line bg-sunk text-ink placeholder:text-ink-3 focus-visible:outline-accent w-full rounded-xl border px-3 py-2 font-sans text-sm leading-snug focus-visible:outline-2 focus-visible:-outline-offset-1",
});

interface TextFieldProps {
  readonly autoFocus?: boolean;
  readonly id?: string;
  readonly maxLength?: number;
  readonly onBlur?: () => void;
  readonly onChange: (value: string) => void;
  readonly onFocus?: () => void;
  readonly onKeyDown?: (event: {
    readonly currentTarget: { readonly blur: () => void };
    readonly key: string;
    readonly metaKey: boolean;
    readonly ctrlKey: boolean;
    readonly preventDefault: () => void;
  }) => void;
  readonly placeholder?: string;
  readonly type?: "text" | "url";
  readonly value: string;
}

export const TextField = ({
  autoFocus = false,
  id,
  maxLength,
  onBlur,
  onChange,
  onFocus,
  onKeyDown,
  placeholder,
  type = "text",
  value,
}: TextFieldProps) => (
  <input
    className={textFieldVariants()}
    data-slot="text-field"
    id={id}
    maxLength={maxLength}
    onChange={(event) => {
      onChange(event.target.value);
    }}
    placeholder={placeholder}
    spellCheck={false}
    type={type}
    value={value}
    {...(autoFocus ? { autoFocus: true } : {})}
    {...(onBlur === undefined ? {} : { onBlur })}
    {...(onFocus === undefined ? {} : { onFocus })}
    {...(onKeyDown === undefined ? {} : { onKeyDown })}
  />
);

TextField.displayName = "TextField";
