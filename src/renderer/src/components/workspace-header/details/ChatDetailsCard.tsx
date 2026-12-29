import { useCallback, useId, useRef, useState } from "react";
import { ChevronDown, Code2, Ellipsis, FileDiff, Folder, GitBranch, Laptop, Plus } from "lucide-react";
import type { GitStatusSnapshot } from "@shared/contracts";
import { editorLabel, isEditorId, type EditorId } from "@shared/editor-ids";
import { gitSyncSummary } from "../../../utils/headerGitActions";
import { HintButton } from "../../HintButton";
import { PullRequestRow } from "../../pull-request-follow/PullRequestRow";
import { DelegatedAgentsLineage } from "../../orchestration/DelegatedAgentsLineage";
import { IconButton } from "../../ui";
import { GitQuickActionIcon } from "../GitActionsControl";
import { useGitActionDispatch } from "../useGitActionDispatch";
import type { ChatDetailsCardProps, ChatDetailsGitActions } from "./chatDetailsTypes";
import { ChatDetailsEditorMenu, type ChatDetailsEditorOption } from "./ChatDetailsEditorMenu";
import { ChatDetailsGitMenu } from "./ChatDetailsGitMenu";
import { ChatDetailsMeters } from "./ChatDetailsMeters";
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

function useAnchoredMenu(): {
  anchor: HTMLButtonElement | null;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  toggle: (trigger: HTMLButtonElement) => void;
  close: (restoreFocus: boolean) => void;
} {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const toggle = useCallback((trigger: HTMLButtonElement) => setAnchor((open) => open ? null : trigger), []);
  const close = useCallback((restoreFocus: boolean) => {
    setAnchor(null);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);
  return { anchor, triggerRef, toggle, close };
}

function ChangesRow({ gitStatus, onOpenChanges }: { gitStatus: GitStatusSnapshot; onOpenChanges: (() => void) | undefined }): React.JSX.Element {
  const summary = chatDetailsChangesSummary(gitStatus);
  const content = <>
    <FileDiff size={16} className="chat-details-row-icon" aria-hidden="true" />
    <span className="chat-details-row-label">
      Changes{summary.state === "Partial" && <span className="chat-details-row-state">Partial</span>}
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

function OpenInEditorControl({ editor, options, onOpenInEditor }: {
  editor: EditorId;
  options: readonly ChatDetailsEditorOption[];
  onOpenInEditor: (editor: EditorId) => void;
}): React.JSX.Element {
  const menuId = useId();
  const menu = useAnchoredMenu();
  const menuOpen = menu.anchor !== null;
  return (
    <>
      <IconButton label={`Open in ${editorLabel(editor)}`} className="chat-details-row-action" onClick={() => onOpenInEditor(editor)}>
        <Code2 size={16} aria-hidden="true" />
      </IconButton>
      {options.length > 1 && (
        <IconButton
          ref={menu.triggerRef}
          label="Choose editor"
          className="chat-details-row-action is-chevron"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={(event) => menu.toggle(event.currentTarget)}
        >
          <ChevronDown size={14} aria-hidden="true" />
        </IconButton>
      )}
      {menu.anchor && (
        <ChatDetailsEditorMenu
          id={menuId}
          anchor={menu.anchor}
          options={options}
          current={editor}
          onClose={menu.close}
          onSelect={(next) => {
            menu.close(false);
            onOpenInEditor(next);
          }}
        />
      )}
    </>
  );
}

function aheadBehind(ahead: number, behind: number): string {
  return [ahead > 0 && `↑${ahead}`, behind > 0 && `↓${behind}`].filter(Boolean).join(" ");
}

function BranchRow({ gitStatus, gitBusy, git }: {
  gitStatus: GitStatusSnapshot;
  gitBusy: boolean;
  git: ChatDetailsGitActions;
}): React.JSX.Element {
  const menuId = useId();
  const menu = useAnchoredMenu();
  const menuOpen = menu.anchor !== null;
  const branch = gitStatus.branch ?? "Detached HEAD";
  const sync = aheadBehind(gitStatus.ahead, gitStatus.behind);
  const summary = gitSyncSummary(gitStatus);
  const hint = gitStatus.branch && summary ? `${summary} · Switch or create a branch` : "Switch or create a branch";
  const { quickAction, runQuickAction, preloadQuickAction, preloadMenu, onMenuOpen } = useGitActionDispatch(gitStatus, gitBusy, git);
  return (
    <div className="chat-details-row-group" data-open={menuOpen || undefined}>
      <HintButton type="button" className="chat-details-row" hint={hint} aria-label={`Branch ${branch}`} onClick={git.onOpenBranches}>
        <GitBranch size={16} className="chat-details-row-icon" aria-hidden="true" />
        <span className="chat-details-row-label">{branch}</span>
        {sync && <span className="chat-details-row-trailing">{sync}</span>}
      </HintButton>
      <HintButton
        type="button"
        className="icon-button chat-details-row-action"
        aria-label={quickAction.label}
        aria-disabled={quickAction.disabled || undefined}
        hint={quickAction.hint ?? quickAction.label}
        data-chat-details-git-quick-action={quickAction.kind}
        onFocus={preloadQuickAction}
        onPointerEnter={preloadQuickAction}
        onClick={runQuickAction}
      >
        <GitQuickActionIcon quickAction={quickAction} size={16} />
      </HintButton>
      <IconButton
        ref={menu.triggerRef}
        label="More Git actions"
        className="chat-details-row-action"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        onFocus={preloadMenu}
        onPointerEnter={preloadMenu}
        onClick={(event) => {
          if (!menuOpen) onMenuOpen();
          menu.toggle(event.currentTarget);
        }}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </IconButton>
      {menu.anchor && (
        <ChatDetailsGitMenu id={menuId} anchor={menu.anchor} status={gitStatus} busy={gitBusy} git={git} onClose={menu.close} />
      )}
    </div>
  );
}

export default function ChatDetailsCard(props: ChatDetailsCardProps): React.JSX.Element {
  const { conversationId, checkoutPath, details, gitStatus, gitBusy, git, usage, onOpenFolder, onOpenInEditor, onOpenChanges, onAddAction } = props;
  const checkoutName = checkoutPath?.split(/[\\/]/u).filter(Boolean).at(-1) ?? checkoutPath ?? "";
  const editor = onOpenInEditor ? openInEditor(props) : null;
  const repository = gitStatus?.isRepository && git ? gitStatus : null;
  const checkoutLabelId = useId();
  return (
    <div className="chat-details-scroll">
      <section className="chat-details-section chat-details-header" aria-label="Workspace">
        <div className="chat-details-row is-static" role="group" aria-labelledby={checkoutLabelId}>
          <Laptop size={16} className="chat-details-row-icon" aria-hidden="true" />
          <span id={checkoutLabelId} className="chat-details-row-label">{checkoutName}</span>
          <IconButton label="Open folder" className="chat-details-row-action" onClick={onOpenFolder}>
            <Folder size={16} aria-hidden="true" />
          </IconButton>
          {editor && onOpenInEditor && (
            <OpenInEditorControl editor={editor} options={chatDetailsEditorOptions(props)} onOpenInEditor={onOpenInEditor} />
          )}
        </div>
      </section>
      {(repository || props.followedPullRequest || onAddAction) && (
        <div className="chat-details-section">
          {(repository || props.followedPullRequest) && (
            <section className="chat-details-rows" aria-label="Version control">
              {repository && git && <BranchRow gitStatus={repository} gitBusy={gitBusy} git={git} />}
              {repository && <ChangesRow gitStatus={repository} onOpenChanges={onOpenChanges} />}
              {props.followedPullRequest && <PullRequestRow key={props.followedPullRequest.follow.linkId} {...props.followedPullRequest} />}
            </section>
          )}
          {onAddAction && (
            <button type="button" className="chat-details-row is-muted" onClick={onAddAction}>
              <Plus size={16} className="chat-details-row-icon" aria-hidden="true" />
              <span className="chat-details-row-label">Add action</span>
            </button>
          )}
        </div>
      )}
      <ChatDetailsMeters usage={usage} />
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
