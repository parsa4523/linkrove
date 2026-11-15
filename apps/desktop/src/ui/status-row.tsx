// StatusRow — settings row-card: status dot + bold name + status text +
// optional ellipsized path, trailing timestamp and pill action. Mirrors the
// Doop `StatusRow` (ce6xvgk8y9). Visuals in the .strow rules in index.css.
interface StatusRowProps {
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
  };
  readonly dot: "none" | "idle" | "ok";
  readonly name: string;
  readonly path?: string;
  readonly status: string;
  readonly when?: string;
}

export const StatusRow = ({
  action,
  dot,
  name,
  path,
  status,
  when,
}: StatusRowProps) => (
  <div className="strow" data-dot={dot}>
    <span aria-hidden className="stdot" />
    <span className="stid">{name}</span>
    <span className="stst">{status}</span>
    {path === undefined ? null : <span className="stpath">{path}</span>}
    {when === undefined ? null : <span className="stwhen">{when}</span>}
    {action === undefined ? null : (
      <button className="stpill" onClick={action.onClick} type="button">
        {action.label}
      </button>
    )}
  </div>
);

StatusRow.displayName = "StatusRow";
