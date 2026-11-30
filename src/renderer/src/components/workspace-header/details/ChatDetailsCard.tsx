import { Code2, Folder, GitBranch, GitPullRequest, Laptop, Plus } from "lucide-react";
import { editorLabel, isEditorId, type EditorId } from "@shared/editor-ids";
import { gitSyncSummary, headerGitActions } from "../../../utils/headerGitActions";
import { HintButton } from "../../HintButton";
import { DelegatedAgentsLineage } from "../../orchestration/DelegatedAgentsLineage";
import { IconButton } from "../../ui";
import type { ChatDetailsCardProps } from "./chatDetailsTypes";
import "./ChatDetailsCard.css";

function openInEditor({ preferredEditor, detectedEditors }: Pick<ChatDetailsCardProps, "preferredEditor" | "detectedEditors">): EditorId | null {
  if (preferredEditor && isEditorId(preferredEditor)) return preferredEditor;
  const detected = detectedEditors?.[0]?.id;
  return detected && isEditorId(detected) ? detected : null;
}

function aheadBehind(ahead: number, behind: number): string {
  return [ahead > 0 && `↑${ahead}`, behind > 0 && `↓${behind}`].filter(Boolean).join(" ");
}

function VersionControlSection({ gitStatus, gitBusy, onOpenBranches, onOpenPullRequest }: Pick<ChatDetailsCardProps,
  "gitStatus" | "gitBusy" | "onOpenBranches" | "onOpenPullRequest">): React.JSX.Element | null {
  if (!gitStatus?.isRepository) return null;
  const pullRequest = headerGitActions(gitStatus, gitBusy).find(({ id }) => id === "pull-request");
  const branch = gitStatus.branch ?? "Detached HEAD";
  const sync = aheadBehind(gitStatus.ahead, gitStatus.behind);
  const summary = gitSyncSummary(gitStatus);
  const hint = gitStatus.branch && summary ? `${summary} · Switch or create a branch` : "Switch or create a branch";
  const branchContent = <>
    <GitBranch size={16} className="chat-details-row-icon" aria-hidden="true" />
    <span className="chat-details-row-label">{branch}</span>
    {sync && <span className="chat-details-row-trailing">{sync}</span>}
  </>;
  return (
    <section className="chat-details-section" aria-label="Version control">
      {onOpenBranches
        ? <HintButton type="button" className="chat-details-row" hint={hint} aria-label={`Branch ${branch}`}
          onClick={onOpenBranches}>{branchContent}</HintButton>
        : <div className="chat-details-row is-static">{branchContent}</div>}
      {pullRequest && onOpenPullRequest && gitStatus.pullRequest?.available === true && (
        <HintButton
          type="button"
          className="chat-details-row"
          hint={pullRequest.detail}
          aria-disabled={pullRequest.disabled || undefined}
          onClick={() => { if (!pullRequest.disabled) onOpenPullRequest(); }}
        >
          <GitPullRequest size={16} className="chat-details-row-icon" aria-hidden="true" />
          <span className="chat-details-row-label">Pull request</span>
        </HintButton>
      )}
    </section>
  );
}

export default function ChatDetailsCard(props: ChatDetailsCardProps): React.JSX.Element {
  const { conversationId, checkoutPath, details, onOpenFolder, onOpenInEditor, onAddAction } = props;
  const checkoutName = checkoutPath?.split(/[\\/]/u).filter(Boolean).at(-1) ?? checkoutPath ?? "";
  const editor = onOpenInEditor ? openInEditor(props) : null;
  return (
    <div className="chat-details-scroll">
      <section className="chat-details-section" aria-label="Workspace">
        <div className="chat-details-row is-static">
          <Laptop size={16} className="chat-details-row-icon" aria-hidden="true" />
          <span className="chat-details-row-label">{checkoutName}</span>
          <IconButton label="Open folder" className="chat-details-row-action" onClick={onOpenFolder}>
            <Folder size={16} aria-hidden="true" />
          </IconButton>
        </div>
        {editor && onOpenInEditor && (
          <button type="button" className="chat-details-row" onClick={() => onOpenInEditor(editor)}>
            <Code2 size={16} className="chat-details-row-icon" aria-hidden="true" />
            <span className="chat-details-row-label">{`Open in ${editorLabel(editor)}`}</span>
          </button>
        )}
        {onAddAction && (
          <button type="button" className="chat-details-row is-muted" onClick={onAddAction}>
            <Plus size={16} className="chat-details-row-icon" aria-hidden="true" />
            <span className="chat-details-row-label">Add project action</span>
          </button>
        )}
      </section>
      <VersionControlSection {...props} />
      {details && (
        <DelegatedAgentsLineage
          conversationId={conversationId}
          conversations={details.conversations}
          openAgent={details.openAgent}
          delegation={details.delegation}
          run={details.run}
          panelUnavailableReason={details.panelUnavailableReason}
          allowedCommands={details.allowedDelegationCommands}
          archivedChildren={details.archivedChildren}
          nativeAgents={details.nativeAgents}
          openNativeAgent={details.openNativeAgent}
        />
      )}
    </div>
  );
}
