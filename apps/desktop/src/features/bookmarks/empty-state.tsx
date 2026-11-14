// EmptyState: the design's dashed placeholder for empty views.
export const EmptyState = ({
  hint,
  title,
}: {
  readonly hint: string;
  readonly title: string;
}) => (
  <div className="border-line mt-8 flex flex-col items-center gap-1.5 rounded-2xl border border-dashed p-10 text-center">
    <p className="font-display text-ink text-sm font-semibold">{title}</p>
    <p className="text-ink-faint text-xs">{hint}</p>
  </div>
);
