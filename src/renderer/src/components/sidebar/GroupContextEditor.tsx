import { GitBranch, GitPullRequest, UserRound } from "lucide-react";
import { memo, useCallback, useId, useRef, useState } from "react";
import {
  GROUP_BRANCH_LIMIT,
  GROUP_NOTE_LIMIT,
  GROUP_OWNER_LIMIT,
  GROUP_PR_LIMIT,
  validGroupBranch,
  validGroupOwner,
  validGroupPullRequest,
} from "@shared/conversation-group-context";
import type { GroupContext } from "@shared/conversation-group-context-schemas";
import { groupPrLabel, type AssignmentField, type GroupAssignment, type GroupChat } from "./groupContextModel";
import { ProjectMark } from "./ProjectMark";

const AssignmentRow = memo(function AssignmentRow({ member, chat, expanded, toggle, change, onNotice }: {
  member: GroupAssignment;
  chat: GroupChat;
  expanded: boolean;
  toggle: (id: string) => void;
  change: (id: string, field: AssignmentField, value: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { conversationId, owner, branch, pullRequestUrl } = member;
  const edit = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  const canOpen = validGroupPullRequest(pullRequestUrl);
  const invalid = !validGroupOwner(owner) || !validGroupBranch(branch) || (pullRequestUrl && !canOpen);
  const open = async (): Promise<void> => {
    if (!canOpen) return;
    try {
      await window.inertia.openExternal(pullRequestUrl);
    } catch {
      onNotice("Couldn’t open this pull request in your browser.");
    }
  };
  return (
    <li className="group-brief-chat" onKeyDown={(event) => {
      if (event.key !== "Escape" || !expanded || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      toggle(conversationId);
      edit.current?.focus();
    }}>
      <div className="group-brief-chat-line">
        <ProjectMark project={chat.project} size={22} />
        <div>
          <strong>{chat.conversation.title}</strong>
          <span>{chat.projectName} · {chat.account}</span>
        </div>
        <button ref={edit} type="button" className="text-button" aria-expanded={expanded}
          aria-label={(expanded ? "Done editing " : "Edit ") + chat.label} onClick={() => toggle(conversationId)}>
          {expanded ? "Done" : "Edit"}
        </button>
      </div>
      {expanded ? (
        <div className="group-brief-fields">
          <label className="dialog-field">
            Owner
            <input autoFocus value={owner} maxLength={GROUP_OWNER_LIMIT} placeholder="Name or role"
              aria-invalid={!validGroupOwner(owner)} onChange={(event) => change(conversationId, "owner", event.target.value)} />
          </label>
          <div className="dialog-field">
            <label htmlFor={inputId}>Branch</label>
            <input id={inputId} value={branch} maxLength={GROUP_BRANCH_LIMIT} placeholder="feature/branch" spellCheck={false}
              aria-invalid={!validGroupBranch(branch)} onChange={(event) => change(conversationId, "branch", event.target.value)} />
            {chat.suggestedBranch && branch !== chat.suggestedBranch && (
              <button type="button" className="text-button" onClick={() => change(conversationId, "branch", chat.suggestedBranch)}>
                Use {chat.suggestedBranch} from chat
              </button>
            )}
          </div>
          <label className="dialog-field">
            GitHub pull request
            <input type="url" value={pullRequestUrl} maxLength={GROUP_PR_LIMIT} spellCheck={false}
              aria-invalid={Boolean(pullRequestUrl && !canOpen)} placeholder="https://github.com/owner/repo/pull/123"
              onChange={(event) => change(conversationId, "pullRequestUrl", event.target.value.trim())} />
          </label>
        </div>
      ) : (
        <div className="group-brief-facts">
          {invalid && <span className="dialog-error">Check chat details</span>}
          <span><UserRound size={14} aria-hidden="true" />{owner || "Unassigned"}</span>
          {(branch || chat.suggestedBranch) && (
            <span><GitBranch size={14} aria-hidden="true" />{branch || chat.suggestedBranch}{!branch && <small>· From chat</small>}</span>
          )}
          {canOpen && (
            <button type="button" className="text-button" title={pullRequestUrl} onClick={() => void open()}>
              <GitPullRequest size={14} aria-hidden="true" />{groupPrLabel(pullRequestUrl)}
            </button>
          )}
        </div>
      )}
    </li>
  );
});

export function GroupContextEditor({ draft, chats, onChange, onNotice }: {
  draft: GroupContext;
  chats: ReadonlyMap<string, GroupChat>;
  onChange: (update: (draft: GroupContext) => GroupContext) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const [editing, setEditing] = useState<string | null>(null);
  const toggle = useCallback((id: string) => setEditing((current) => current === id ? null : id), []);
  const change = useCallback((id: string, field: AssignmentField, value: string) => {
    onChange((current) => ({
      ...current,
      members: current.members.map((row) => row.conversationId === id ? { ...row, [field]: value } : row),
    }));
  }, [onChange]);
  const note = (field: "brief" | "decisions", value: string): void => onChange((current) => ({ ...current, [field]: value }));
  return (
    <>
      <label className="dialog-field">
        Brief
        <textarea rows={3} value={draft.brief} maxLength={GROUP_NOTE_LIMIT} placeholder="What are we working toward?"
          onChange={(event) => note("brief", event.target.value)} />
      </label>
      <label className="dialog-field">
        Decisions
        <textarea rows={2} value={draft.decisions} maxLength={GROUP_NOTE_LIMIT} placeholder="What have we agreed on?"
          onChange={(event) => note("decisions", event.target.value)} />
      </label>
      <h3>Chats</h3>
      <ul className="group-brief-chats">
        {draft.members.map((member) => {
          const id = member.conversationId;
          const chat = chats.get(id);
          if (!chat) return null;
          return (
            <AssignmentRow key={id} member={member} chat={chat} expanded={editing === id}
              toggle={toggle} onNotice={onNotice} change={change} />
          );
        })}
      </ul>
    </>
  );
}
