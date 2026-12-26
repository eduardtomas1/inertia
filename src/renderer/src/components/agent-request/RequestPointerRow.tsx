import type { ReactNode } from "react";
import { useStatusReveal } from "../status-surface/StatusSurface";
import "./RequestPointerRow.css";

export function RequestPointerRow({
  name,
  icon,
  label,
  summary,
  action,
  statusId,
  kind,
  state,
}: {
  name: string;
  icon: ReactNode;
  label: string;
  summary?: string | null;
  action: string;
  statusId: string;
  kind: string;
  state: string;
}): React.JSX.Element {
  const reveal = useStatusReveal();
  return (
    <div
      className="request-pointer-row"
      role="group"
      aria-label={name}
      data-agent-request-kind={kind}
      data-agent-request-state={state}
    >
      <span className="request-pointer-row-icon" aria-hidden="true">{icon}</span>
      <span className="request-pointer-row-label">
        <span>{label}</span>
        {summary && <span className="request-pointer-row-summary">{summary}</span>}
      </span>
      <button type="button" className="request-pointer-row-action" onClick={() => reveal(statusId)}>
        {action}
      </button>
    </div>
  );
}
