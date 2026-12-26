import { ChevronRight, TriangleAlert } from "lucide-react";

export function FailureSummary({
  title,
  reason,
  expandable = true,
}: {
  title: string;
  reason: string | null;
  expandable?: boolean;
}): React.JSX.Element {
  return (
    <>
      <TriangleAlert size={14} aria-hidden="true" />
      <span className="turn-failure-heading">
        <strong>{title}</strong>
        {reason && <span className="turn-failure-reason">{reason}</span>}
      </span>
      {expandable && <small>Details</small>}
      {expandable && <ChevronRight size={14} className="turn-work-chevron" aria-hidden="true" />}
    </>
  );
}
