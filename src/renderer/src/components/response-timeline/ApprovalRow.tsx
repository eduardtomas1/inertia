import { useId, useRef, useState } from "react";
import { Ellipsis, FilePen, KeyRound, Shield, Terminal } from "lucide-react";
import type { AgentApprovalDecision, AgentApprovalRequest } from "@shared/contracts";
import { runRequestResponse } from "../agent-request/requestResponse";
import "./ApprovalRow.css";

const KIND_PRESENTATION = {
  command: { Icon: Terminal, label: "Command approval", noun: "Command" },
  "file-change": { Icon: FilePen, label: "File change approval", noun: "File change" },
  permissions: { Icon: KeyRound, label: "Permission approval", noun: "Permissions" },
} as const satisfies Record<AgentApprovalRequest["kind"], { Icon: typeof Shield; label: string; noun: string }>;

const DECISION_LABEL: Record<AgentApprovalDecision, string> = {
  approve: "Approve once",
  deny: "Deny",
  cancel: "Cancel turn",
};

export function approvalDetailRows(request: AgentApprovalRequest): Array<[string, string]> {
  return ([
    ["Location", request.cwd],
    ["Network", request.networkScope && `${request.networkScope.protocol.toUpperCase()} · ${request.networkScope.host}`],
    ["Requested access", request.permissionRoots.length > 0 && request.permissionRoots.map(({ access, path }) => `${access}: ${path}`).join(" · ")],
  ] as Array<[string, string | null | false]>).filter((row): row is [string, string] => Boolean(row[1]));
}

export function ApprovalRow({
  request,
  onRespond,
}: {
  request: AgentApprovalRequest;
  onRespond: (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  const reasonId = `${baseId}-reason`;
  const detailsId = `${baseId}-details`;
  const presentation = KIND_PRESENTATION[request.kind] ?? KIND_PRESENTATION.command;
  const { Icon } = presentation;
  const can = (decision: AgentApprovalDecision): boolean => request.availableDecisions.includes(decision);
  const detailRows = approvalDetailRows(request);
  const detail = request.detail && request.detail !== request.command && request.detail !== request.reason ? request.detail : null;
  const hasDetails = Boolean(request.command && request.title) || Boolean(detail) || detailRows.length > 0 || can("cancel");
  const respond = (decision: AgentApprovalDecision): void => {
    if (busy || !can(decision)) return;
    void runRequestResponse(rowRef.current, setBusy, () => onRespond(request, decision));
  };
  const decisionButton = (decision: AgentApprovalDecision, className: string): React.JSX.Element | null => can(decision) ? (
    <button
      type="button"
      className={className}
      data-agent-request-decision={decision}
      disabled={busy}
      onClick={() => respond(decision)}
    >
      {DECISION_LABEL[decision]}
    </button>
  ) : null;

  return (
    <div
      ref={rowRef}
      className="approval-row"
      role="group"
      aria-label={request.title}
      aria-describedby={request.reason ? reasonId : undefined}
      aria-busy={busy}
      data-agent-request-kind={request.kind}
      data-agent-request-state="approval"
      data-details-open={detailsOpen || undefined}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
          event.preventDefault();
          respond("approve");
          return;
        }
        if (event.key === "Escape" && detailsOpen) {
          event.preventDefault();
          setDetailsOpen(false);
          moreRef.current?.focus();
        }
      }}
    >
      <div className="approval-row-head">
        <Icon className="approval-row-icon" size={16} aria-hidden="true" />
        <span className="approval-row-label">
          <span className="visually-hidden">{presentation.label}: </span>
          {request.command ? (
            <code className="approval-row-command" aria-label="Command awaiting approval">{request.command}</code>
          ) : (
            <span className="approval-row-title">{request.title}</span>
          )}
        </span>
      </div>
      <div className="approval-row-body">
        {request.reason && <p id={reasonId} className="approval-row-reason">{request.reason}</p>}
        <div className="approval-row-actions">
          <span className="approval-row-status">
            <Shield size={14} aria-hidden="true" />
            Waiting for approval
          </span>
          {(can("approve") || can("deny") || hasDetails) && <span className="approval-row-separator" aria-hidden="true">·</span>}
          {decisionButton("approve", "approval-row-action is-primary")}
          {decisionButton("deny", "approval-row-action")}
          {hasDetails && (
            <button
              ref={moreRef}
              type="button"
              className="approval-row-action is-more"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              aria-label={detailsOpen ? "Hide approval details" : "Show approval details"}
              onClick={() => setDetailsOpen((open) => !open)}
            >
              <Ellipsis size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        {hasDetails && (
          <div id={detailsId} className="approval-row-details" hidden={!detailsOpen}>
            {request.command && request.title && <p className="approval-row-detail-title">{presentation.noun} · {request.title}</p>}
            {detail && <p className="approval-row-detail">{detail}</p>}
            {detailRows.length > 0 && (
              <dl className="approval-row-facts">
                {detailRows.flatMap(([label, value]) => [<dt key={label}>{label}</dt>, <dd key={`${label}-value`}>{value}</dd>])}
              </dl>
            )}
            {can("cancel") && (
              <div className="approval-row-detail-actions">
                {decisionButton("cancel", "approval-row-action is-danger")}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
