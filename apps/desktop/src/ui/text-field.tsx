// The sheet's sunk text input — mirrors the Doop `TextField` (c29pscq2p0).
// Visuals in the .tfield rules in index.css.
interface TextFieldProps {
  readonly autoFocus?: boolean;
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
  onBlur,
  onChange,
  onFocus,
  onKeyDown,
  placeholder,
  type = "text",
  value,
}: TextFieldProps) => (
  <input
    className="tfield app-no-drag"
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
