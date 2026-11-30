// StatusRow — settings row-card: status dot + bold name + status text +
// optional ellipsized path, trailing timestamp and pill actions.
interface StatusRowAction {
  readonly label: string;
  readonly onClick: () => void;
}

interface StatusRowProps {
  readonly action?: StatusRowAction;
  readonly dot: "none" | "idle" | "ok";
  readonly name: string;
  readonly path?: string;
  readonly secondaryAction?: StatusRowAction;
  readonly status: string;
  readonly when?: string;
}

export const StatusRow = ({
  action,
  dot,
  name,
  path,
  secondaryAction,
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
    {secondaryAction === undefined ? null : (
      <button
        className="stpill"
        onClick={secondaryAction.onClick}
        type="button"
      >
        {secondaryAction.label}
      </button>
    )}
  </div>
);

StatusRow.displayName = "StatusRow";
