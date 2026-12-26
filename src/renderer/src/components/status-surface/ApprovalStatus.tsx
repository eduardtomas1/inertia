import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import type { AgentApprovalDecision, AgentApprovalRequest } from "@shared/contracts";
import {
  approvalDetail,
  approvalGrantRows,
  approvalPresentation,
} from "./approvalPresentation";
import { approvalSummary } from "./requestSummaries";
import { focusStatusElement, STATUS_AUTOFOCUS_ATTRIBUTE, StatusItem } from "./StatusSurface";

export const APPROVAL_DECISION_GUARD_MS = 400;

export type RespondToApproval = (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;

const DECISION_LABEL: Record<AgentApprovalDecision, string> = {
  approve: "Approve once",
  deny: "Decline",
  cancel: "Cancel turn",
};

function Facts({ rows }: { rows: ReadonlyArray<readonly [string, string]> }): React.JSX.Element | null {
  return rows.length === 0 ? null : (
    <dl className="status-panel-facts">
      {rows.flatMap(([label, value]) => [<dt key={label}>{label}</dt>, <dd key={`${label}-value`}>{value}</dd>])}
    </dl>
  );
}

function ApprovalRequestBody({
  request,
  source,
  reasonId,
  detailsId,
  detailsOpen,
  cancel,
  onShown,
}: {
  request: AgentApprovalRequest;
  source: string | null;
  reasonId: string;
  detailsId: string;
  detailsOpen: boolean;
  cancel: React.ReactNode;
  onShown: () => () => void;
}): React.JSX.Element {
  useEffect(() => onShown(), [onShown]);
  const presentation = approvalPresentation(request);
  const detail = approvalDetail(request);
  return (
    <div className="status-approval" aria-describedby={request.reason ? reasonId : undefined}>
      <div className="status-panel-heading">
        <h3 className="status-panel-title">{presentation.label}</h3>
        {source && <span className="status-panel-note">from <strong>{source}</strong></span>}
      </div>
      {request.command
        ? <code className="status-panel-code" aria-label="Command awaiting approval">{request.command}</code>
        : <p className="status-panel-text" data-strong="">{request.title}</p>}
      <Facts rows={approvalGrantRows(request)} />
      {request.reason && <p id={reasonId} className="status-panel-text">{request.reason}</p>}
      <div id={detailsId} className="status-approval-details" hidden={!detailsOpen}>
        {request.command && request.title && <p className="status-panel-text">{presentation.noun} · {request.title}</p>}
        {detail && <p className="status-panel-text">{detail}</p>}
        <Facts rows={request.cwd ? [["Location", request.cwd]] : []} />
        {cancel}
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
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const answering = useRef(false);
  const detailsToggle = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  const reasonId = `${baseId}-reason`;
  const detailsId = `${baseId}-details`;
  const can = (decision: AgentApprovalDecision): boolean => request.availableDecisions.includes(decision);
  const hasDetails = Boolean(request.command && request.title) || Boolean(approvalDetail(request)) || Boolean(request.cwd) || can("cancel");
  const blocked = busy || !armed;
  const arm = useCallback((): (() => void) => {
    const timer = window.setTimeout(() => setArmed(true), APPROVAL_DECISION_GUARD_MS);
    return () => {
      window.clearTimeout(timer);
      setArmed(false);
    };
  }, []);
  const decide = (decision: AgentApprovalDecision): void => {
    if (answering.current || !armed || !can(decision)) return;
    answering.current = true;
    setBusy(true);
    void onRespond(request, decision).catch(() => undefined).finally(() => {
      answering.current = false;
      setBusy(false);
    });
  };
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
    <StatusItem
      {...approvalSummary(request, source)}
      defaultExpanded
      busy={busy}
      onKeyDown={(event, expanded) => {
        if (!expanded || event.defaultPrevented) return;
        if (event.key === "Escape" && detailsOpen) {
          event.preventDefault();
          setDetailsOpen(false);
          focusStatusElement(detailsToggle.current);
          return;
        }
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
        event.preventDefault();
        decide("approve");
      }}
      footer={(
        <div className="status-panel-actions">
          {hasDetails && (
            <button
              ref={detailsToggle}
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
      )}
    >
      <ApprovalRequestBody
        request={request}
        source={source}
        reasonId={reasonId}
        detailsId={detailsId}
        detailsOpen={detailsOpen}
        cancel={decisionButton("cancel")}
        onShown={arm}
      />
    </StatusItem>
  );
}
