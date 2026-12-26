import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import type { AgentApprovalDecision, AgentApprovalRequest } from "@shared/contracts";
import { useDismissibleMenu } from "../../hooks/useDismissibleMenu";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import { approvalFacts, approvalReason } from "./approvalPresentation";
import { approvalSummary } from "./requestSummaries";
import { focusStatusElement, STATUS_AUTOFOCUS_ATTRIBUTE, StatusItem } from "./StatusSurface";

export const APPROVAL_DECISION_GUARD_MS = 400;

export type RespondToApproval = (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;

const DECISION_LABEL: Record<AgentApprovalDecision, string> = {
  approve: "Approve once",
  deny: "Decline",
  cancel: "Cancel turn",
};

function ApprovalRequestBody({
  request,
  source,
  onShown,
}: {
  request: AgentApprovalRequest;
  source: string | null;
  onShown: () => () => void;
}): React.JSX.Element {
  useEffect(() => onShown(), [onShown]);
  const reasonId = useId();
  const reason = approvalReason(request);
  const facts = approvalFacts(request, source);
  return (
    <div className="status-approval" aria-describedby={reason ? reasonId : undefined}>
      {request.command
        ? <code className="status-panel-code" aria-label="Command awaiting approval">{request.command}</code>
        : <p className="status-panel-title">{request.title}</p>}
      {reason && <p id={reasonId} className="status-panel-text">{reason}</p>}
      {facts.length > 0 && (
        <dl className="status-panel-facts">
          {facts.flatMap(([label, value]) => [<dt key={label}>{label}</dt>, <dd key={`${label}-value`}>{value}</dd>])}
        </dl>
      )}
    </div>
  );
}

function MoreDecisions({
  decisions,
  blocked,
  onDecide,
}: {
  decisions: readonly AgentApprovalDecision[];
  blocked: boolean;
  onDecide: (decision: AgentApprovalDecision) => void;
}): React.JSX.Element {
  const menuId = useId();
  const { menu, toggleMenu, dismissMenu, setMenuTrigger, setMenuPopover } = useDismissibleMenu<"decisions">();
  const open = menu !== null;
  const firstItem = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) focusStatusElement(firstItem.current);
  }, [open]);
  return (
    <span className="status-panel-more">
      <button
        ref={(node) => setMenuTrigger("decisions", node)}
        type="button"
        className="status-panel-button"
        data-shape="icon"
        aria-label="More decisions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => toggleMenu("decisions")}
      >
        <Ellipsis size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={(node) => setMenuPopover("decisions", node)}
          id={menuId}
          className="conversation-menu status-panel-menu"
          role="menu"
          aria-label="More decisions"
          onKeyDown={(event) => {
            if (event.key === "Tab") dismissMenu("context-change");
            navigateMenuItems(event);
          }}
        >
          {decisions.map((decision, index) => (
            <button
              ref={index === 0 ? firstItem : undefined}
              key={decision}
              type="button"
              role="menuitem"
              data-agent-request-decision={decision}
              aria-disabled={blocked}
              onClick={() => {
                if (blocked) return;
                dismissMenu("selection");
                onDecide(decision);
              }}
            >
              {DECISION_LABEL[decision]}
            </button>
          ))}
        </div>
      )}
    </span>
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
  const answering = useRef(false);
  const can = (decision: AgentApprovalDecision): boolean => request.availableDecisions.includes(decision);
  const more = request.availableDecisions.filter((decision) => decision !== "approve" && decision !== "deny");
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
  const decisionButton = (decision: "approve" | "deny"): React.JSX.Element | null => can(decision) ? (
    <button
      type="button"
      className="status-panel-button"
      data-agent-request-decision={decision}
      aria-disabled={blocked}
      {...(decision === "deny" ? { [STATUS_AUTOFOCUS_ATTRIBUTE]: "" } : {})}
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
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
        event.preventDefault();
        decide("approve");
      }}
      footer={(
        <div className="status-panel-actions">
          {decisionButton("deny")}
          {decisionButton("approve")}
          {more.length > 0 && <MoreDecisions decisions={more} blocked={blocked} onDecide={decide} />}
        </div>
      )}
    >
      <ApprovalRequestBody request={request} source={source} onShown={arm} />
    </StatusItem>
  );
}
