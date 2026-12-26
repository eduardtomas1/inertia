import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Ellipsis, ShieldAlert } from "lucide-react";
import type { AgentApprovalDecision, AgentApprovalRequest } from "@shared/contracts";
import { runRequestResponse } from "../agent-request/requestResponse";
import { childAgentApprovals } from "../orchestration/child-agent-approvals";
import { useDelegationSurface } from "../orchestration/delegation-surface";
import {
  approvalDetail,
  approvalDetailRows,
  approvalPresentation,
  approvalStatusId,
  approvalSubject,
} from "./approvalPresentation";
import { STATUS_AUTOFOCUS_ATTRIBUTE, StatusItem } from "./StatusSurface";

export const APPROVAL_DECISION_GUARD_MS = 400;

export type RespondToApproval = (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;
type Decide = (decision: AgentApprovalDecision) => void;

const DECISION_LABEL: Record<AgentApprovalDecision, string> = {
  approve: "Approve once",
  deny: "Decline",
  cancel: "Cancel turn",
};

function ApprovalPanel({
  request,
  source,
  onRespond,
  decideRef,
  onBusyChange,
}: {
  request: AgentApprovalRequest;
  source: string | null;
  onRespond: RespondToApproval;
  decideRef: React.RefObject<Decide | null>;
  onBusyChange: (busy: boolean) => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const reasonId = `${baseId}-reason`;
  const detailsId = `${baseId}-details`;
  const presentation = approvalPresentation(request);
  const can = (decision: AgentApprovalDecision): boolean => request.availableDecisions.includes(decision);
  const detailRows = approvalDetailRows(request);
  const detail = approvalDetail(request);
  const hasDetails = Boolean(request.command && request.title) || Boolean(detail) || detailRows.length > 0 || can("cancel");
  const blocked = busy || !armed;
  const decide: Decide = (decision) => {
    if (blocked || !can(decision)) return;
    const updateBusy = (next: boolean): void => {
      setBusy(next);
      onBusyChange(next);
    };
    void runRequestResponse(panelRef.current, updateBusy, () => onRespond(request, decision));
  };
  useEffect(() => {
    const timer = window.setTimeout(() => setArmed(true), APPROVAL_DECISION_GUARD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    decideRef.current = decide;
    return () => { decideRef.current = null; };
  });
  const decisionButton = (decision: AgentApprovalDecision, autofocus = false): React.JSX.Element | null => can(decision) ? (
    <button
      type="button"
      className="status-panel-button"
      data-agent-request-decision={decision}
      data-emphasis={decision === "cancel" ? "quiet" : undefined}
      aria-disabled={blocked}
      {...(autofocus ? { [STATUS_AUTOFOCUS_ATTRIBUTE]: "" } : {})}
      onClick={() => decide(decision)}
    >
      {DECISION_LABEL[decision]}
    </button>
  ) : null;
  return (
    <div ref={panelRef} className="status-approval" aria-describedby={request.reason ? reasonId : undefined}>
      <div className="status-panel-heading">
        <h3 className="status-panel-title">{presentation.label}</h3>
        {source && <span className="status-panel-note">from <strong>{source}</strong></span>}
      </div>
      {request.command
        ? <code className="status-panel-code" aria-label="Command awaiting approval">{request.command}</code>
        : <p className="status-panel-text" data-strong="">{request.title}</p>}
      {request.reason && <p id={reasonId} className="status-panel-text">{request.reason}</p>}
      {hasDetails && (
        <div id={detailsId} className="status-approval-details" hidden={!detailsOpen}>
          {request.command && request.title && <p className="status-panel-text">{presentation.noun} · {request.title}</p>}
          {detail && <p className="status-panel-text">{detail}</p>}
          {detailRows.length > 0 && (
            <dl className="status-panel-facts">
              {detailRows.flatMap(([label, value]) => [<dt key={label}>{label}</dt>, <dd key={`${label}-value`}>{value}</dd>])}
            </dl>
          )}
          {decisionButton("cancel")}
        </div>
      )}
      <div className="status-panel-actions">
        {hasDetails && (
          <button
            type="button"
            className="status-panel-button"
            data-shape="icon"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            aria-label={detailsOpen ? "Hide approval details" : "Show approval details"}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            <Ellipsis size={14} aria-hidden="true" />
          </button>
        )}
        {decisionButton("deny", true)}
        {decisionButton("approve")}
      </div>
    </div>
  );
}

export function ApprovalStatus({
  request,
  source = null,
  onRespond,
}: {
  request: AgentApprovalRequest;
  source?: string | null;
  onRespond: RespondToApproval;
}): React.JSX.Element {
  const decideRef = useRef<Decide | null>(null);
  const [busy, setBusy] = useState(false);
  const subject = approvalSubject(request);
  const title = source ? "Subagent approval needed" : "Approval needed";
  return (
    <StatusItem
      id={approvalStatusId(request.id)}
      kind="approval"
      tone="attention"
      icon={<ShieldAlert size={16} />}
      title={title}
      detail={subject}
      announcement={source
        ? `${title} from ${source}: ${subject}`
        : `${title}: ${subject}`}
      defaultExpanded
      busy={busy}
      attributes={{
        "data-agent-request-kind": request.kind,
        "data-agent-request-state": "approval",
        "data-agent-request-id": request.id,
        "data-child-conversation-id": source ? request.conversationId : undefined,
      }}
      onKeyDown={(event, expanded) => {
        if (!expanded || event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
        event.preventDefault();
        decideRef.current?.("approve");
      }}
    >
      <ApprovalPanel
        key={request.id}
        request={request}
        source={source}
        onRespond={onRespond}
        decideRef={decideRef}
        onBusyChange={setBusy}
      />
    </StatusItem>
  );
}

export function ApprovalStatuses({
  owned,
  all,
  onRespond,
}: {
  owned: readonly AgentApprovalRequest[];
  all: readonly AgentApprovalRequest[] | undefined;
  onRespond: RespondToApproval;
}): React.JSX.Element {
  const delegation = useDelegationSurface()?.delegation;
  const children = useMemo(() => childAgentApprovals(all ?? [], delegation), [all, delegation]);
  return (
    <>
      {owned.map((request) => <ApprovalStatus key={request.id} request={request} onRespond={onRespond} />)}
      {children.map(({ request, title }) => (
        <ApprovalStatus key={`${request.conversationId}\u0000${request.id}`} request={request} source={title} onRespond={onRespond} />
      ))}
    </>
  );
}
