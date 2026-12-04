import { useMemo, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { AgentApprovalDecision, AgentApprovalRequest } from "@shared/contracts";
import { composerFocusRestorer } from "../../utils/composerFocusRestore";
import { approvalAccessLines, approvalDetail, childAgentApprovals, type ChildAgentApproval } from "./child-agent-approvals";
import { useDelegationSurface } from "./delegation-surface";
import "./child-agent-approvals.css";

type RespondToApproval = (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;

const DECISIONS = [
  ["cancel", "Cancel turn"],
  ["deny", "Deny"],
  ["approve", "Approve once"],
] as const;

function ChildAgentApprovalCard({ entry, onRespond }: {
  entry: ChildAgentApproval;
  onRespond: RespondToApproval;
}): React.JSX.Element {
  const { request, title } = entry;
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const lines = approvalAccessLines(request);
  const detail = approvalDetail(request);
  const respond = async (decision: AgentApprovalDecision): Promise<void> => {
    if (busy) return;
    const restoreFocus = composerFocusRestorer(cardRef.current);
    setBusy(true);
    try {
      await onRespond(request, decision);
    } catch {
      return;
    } finally {
      setBusy(false);
    }
    restoreFocus();
  };
  return (
    <section
      ref={cardRef}
      className="child-agent-approval"
      aria-label={`Approval from ${title}`}
      aria-busy={busy}
      data-agent-request-kind={request.kind}
      data-child-conversation-id={entry.childConversationId}
    >
      <p className="child-agent-approval-heading">
        <ShieldAlert size={14} aria-hidden="true" />
        <span>Approval needed from <strong>{title}</strong></span>
      </p>
      <p className="child-agent-approval-title">{request.title}</p>
      {request.command && (
        <code className="child-agent-approval-command" aria-label="Command awaiting approval">{request.command}</code>
      )}
      {detail && <p className="child-agent-approval-detail">{detail}</p>}
      {lines.map((line) => <p key={line} className="child-agent-approval-meta">{line}</p>)}
      <div className="child-agent-approval-actions">
        {DECISIONS.map(([decision, label]) => request.availableDecisions.includes(decision) && (
          <button
            type="button"
            key={decision}
            className={decision === "approve" ? "primary-button" : "secondary-button"}
            data-agent-request-decision={decision}
            disabled={busy}
            onClick={() => void respond(decision)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

export function ChildAgentApprovals({ approvals, onRespond }: {
  approvals: readonly AgentApprovalRequest[];
  onRespond: RespondToApproval;
}): React.JSX.Element | null {
  const delegation = useDelegationSurface()?.delegation;
  const entries = useMemo(() => childAgentApprovals(approvals, delegation), [approvals, delegation]);
  if (entries.length === 0) return null;
  return (
    <div className="child-agent-approvals" role="group" aria-label="Subagent approvals">
      {entries.map((entry) => (
        <ChildAgentApprovalCard
          key={`${entry.childConversationId}\u0000${entry.request.id}`}
          entry={entry}
          onRespond={onRespond}
        />
      ))}
    </div>
  );
}
