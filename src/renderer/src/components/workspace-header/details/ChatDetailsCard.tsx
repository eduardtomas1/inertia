import { useCallback, useId, useRef, useState } from "react";
import { ChevronDown, Code2, FileDiff, Folder, GitBranch, GitPullRequest, Laptop, Plus } from "lucide-react";
import type { GitStatusSnapshot } from "@shared/contracts";
import { editorLabel, isEditorId, type EditorId } from "@shared/editor-ids";
import { gitSyncSummary, headerGitActions } from "../../../utils/headerGitActions";
import { HintButton } from "../../HintButton";
import { DelegatedAgentsLineage } from "../../orchestration/DelegatedAgentsLineage";
import { IconButton } from "../../ui";
import type { ChatDetailsCardProps } from "./chatDetailsTypes";
import { ChatDetailsEditorMenu, type ChatDetailsEditorOption } from "./ChatDetailsEditorMenu";
import "./ChatDetailsCard.css";

function openInEditor({ preferredEditor, detectedEditors }: Pick<ChatDetailsCardProps, "preferredEditor" | "detectedEditors">): EditorId | null {
  if (preferredEditor && isEditorId(preferredEditor)) return preferredEditor;
  const detected = detectedEditors?.[0]?.id;
  return detected && isEditorId(detected) ? detected : null;
}

export function chatDetailsEditorOptions({ preferredEditor, detectedEditors }: Pick<ChatDetailsCardProps, "preferredEditor" | "detectedEditors">): ChatDetailsEditorOption[] {
  const options: ChatDetailsEditorOption[] = [];
  if (preferredEditor && isEditorId(preferredEditor)) options.push({ id: preferredEditor, label: editorLabel(preferredEditor) });
  for (const editor of detectedEditors ?? []) {
    if (isEditorId(editor.id) && !options.some(({ id }) => id === editor.id)) options.push({ id: editor.id, label: editor.label });
  }
  return options;
}

export interface ChatDetailsChangesSummary {
  state: "Clean" | "Uncommitted" | "Partial";
  files: number;
  insertions: number;
  deletions: number;
  label: string;
}

export function chatDetailsChangesSummary(gitStatus: GitStatusSnapshot): ChatDetailsChangesSummary {
  const files = gitStatus.files.length;
  const state = gitStatus.truncated ? "Partial" : files === 0 ? "Clean" : "Uncommitted";
  const count = `${files} ${files === 1 ? "file" : "files"}`;
  const scope = state === "Clean" ? "working tree clean" : state === "Partial" ? `at least ${count} changed` : `${count} uncommitted`;
  return {
    state,
    files,
    insertions: gitStatus.insertions,
    deletions: gitStatus.deletions,
    label: `Changes, ${scope}, ${gitStatus.insertions} added, ${gitStatus.deletions} removed`,
  };
}

function ChangesRow({ gitStatus, onOpenChanges }: { gitStatus: GitStatusSnapshot; onOpenChanges: (() => void) | undefined }): React.JSX.Element {
  const summary = chatDetailsChangesSummary(gitStatus);
  const content = <>
    <FileDiff size={16} className="chat-details-row-icon" aria-hidden="true" />
    <span className="chat-details-row-label">
      Changes<span className="chat-details-row-state">{summary.state}</span>
    </span>
    <span className="chat-details-row-stat" aria-hidden="true">
      <span className="stat-additions">+{summary.insertions}</span>
      <span className="stat-deletions">−{summary.deletions}</span>
    </span>
  </>;
  return onOpenChanges
    ? <button type="button" className="chat-details-row" aria-label={summary.label} data-chat-details-changes={summary.state}
      onClick={onOpenChanges}>{content}</button>
    : <div className="chat-details-row is-static" role="group" aria-label={summary.label} data-chat-details-changes={summary.state}>{content}</div>;
}

function OpenInRow({ editor, options, onOpenInEditor }: {
  editor: EditorId;
  options: readonly ChatDetailsEditorOption[];
  onOpenInEditor: (editor: EditorId) => void;
}): React.JSX.Element {
  const menuId = useId();
  const chevronRef = useRef<HTMLButtonElement | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLButtonElement | null>(null);
  const menuOpen = menuAnchor !== null;
  const closeMenu = useCallback((restoreFocus: boolean) => {
    setMenuAnchor(null);
    if (restoreFocus) chevronRef.current?.focus({ preventScroll: true });
  }, []);
  const label = `Open in ${editorLabel(editor)}`;
  if (options.length < 2) {
    return (
      <button type="button" className="chat-details-row" onClick={() => onOpenInEditor(editor)}>
        <Code2 size={16} className="chat-details-row-icon" aria-hidden="true" />
        <span className="chat-details-row-label">{label}</span>
      </button>
    );
  }
  return (
    <div className="chat-details-split" data-open={menuOpen || undefined}>
      <button type="button" className="chat-details-row chat-details-split-primary" onClick={() => onOpenInEditor(editor)}>
        <Code2 size={16} className="chat-details-row-icon" aria-hidden="true" />
        <span className="chat-details-row-label">{label}</span>
      </button>
      <span className="chat-details-split-separator" aria-hidden="true" />
      <button
        ref={chevronRef}
        type="button"
        className="chat-details-split-chevron"
        aria-label="Choose editor"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        onClick={(event) => {
          const trigger = event.currentTarget;
          setMenuAnchor((open) => open ? null : trigger);
        }}
      >
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {menuAnchor && (
        <ChatDetailsEditorMenu
          id={menuId}
          anchor={menuAnchor}
          options={options}
          current={editor}
          onClose={closeMenu}
          onSelect={(next) => {
            closeMenu(false);
            onOpenInEditor(next);
          }}
        />
      )}
    </div>
  );
}

function aheadBehind(ahead: number, behind: number): string {
  return [ahead > 0 && `↑${ahead}`, behind > 0 && `↓${behind}`].filter(Boolean).join(" ");
}

function VersionControlSection({ gitStatus, gitBusy, onOpenBranches, onOpenPullRequest, onOpenChanges }: Pick<ChatDetailsCardProps,
  "gitStatus" | "gitBusy" | "onOpenBranches" | "onOpenPullRequest" | "onOpenChanges">): React.JSX.Element | null {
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
      <ChangesRow gitStatus={gitStatus} onOpenChanges={onOpenChanges} />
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
          <OpenInRow editor={editor} options={chatDetailsEditorOptions(props)} onOpenInEditor={onOpenInEditor} />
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
