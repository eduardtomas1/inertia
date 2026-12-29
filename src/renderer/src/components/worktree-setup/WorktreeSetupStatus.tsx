import { ChevronRight, GitBranch, TriangleAlert } from "lucide-react";
import { StatusItem } from "../status-surface/StatusSurface";
import { SetupCommand } from "./SetupCommand";
import { SetupRecovery, setupReason, type SetupTarget } from "./SetupRecovery";

export default function WorktreeSetupStatus(target: SetupTarget): React.JSX.Element {
  const { project, status, conversationId } = target;
  const failed = status.state === "failed";
  const approval = project.worktreeSetup?.digest === status.digest ? project.worktreeSetup : undefined;
  const action = project.preferences?.actions.find(({ id }) => id === approval?.actionId);
  const title = failed ? "Worktree setup paused" : "Setting up worktree";
  const reason = failed ? setupReason(status) : "Messages wait until setup finishes.";
  const controls = <SetupRecovery key={`${conversationId}:${status.attempt}:${status.state}`} {...target} />;
  return <StatusItem id={`worktree-setup:${conversationId}`} kind={failed ? "error" : "activity"}
    tone={failed ? "attention" : "neutral"} title={action ? title + " · " + action.name : title} detail={reason}
    icon={failed ? <TriangleAlert size={14} /> : <GitBranch size={14} />}
    actions={failed ? undefined : controls} footer={failed ? controls : undefined}
    expandOn={failed ? String(status.attempt) : null}>
    <p className="status-panel-text">{reason}{failed && " Your worktree was kept. Resolving setup releases queued messages. Drafts stay unsent."}</p>
    {action && approval && <details className="worktree-setup-details">
      <summary><ChevronRight size={14} aria-hidden="true" />View command</summary>
      <SetupCommand approval={approval} action={action} />
    </details>}
  </StatusItem>;
}
