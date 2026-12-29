import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Conversation, Project, ServerEvent } from "@shared/contracts";
import type { WorktreeSetupApproval } from "@shared/worktree-setup";
import type { CommandWithoutId } from "../../../lib/runtimeCommands";
import { SettingRow } from "../SettingsLayout";
import type { SettingNotice } from "../useSettingAction";
import { SetupCommand } from "../../worktree-setup/SetupCommand";
import { SetupRecovery, setupReason } from "../../worktree-setup/SetupRecovery";

interface Props {
  project: Project;
  conversations: readonly Conversation[];
  disabled: boolean;
  request?: (command: CommandWithoutId) => Promise<ServerEvent>;
  save(command: CommandWithoutId): Promise<boolean>;
  notice: SettingNotice | null;
}

interface Review {
  actionId: string;
  includeAgents: boolean;
  binding: string;
  preview?: WorktreeSetupApproval;
  error?: string;
}

const noActions: never[] = [];

function reviewBinding(project: Project, actionId: string): string {
  const action = project.preferences?.actions.find(({ id }) => id === actionId);
  const approval = project.worktreeSetup;
  return JSON.stringify([
    project.id, project.repositoryIdentity, project.repositoryRoot, project.repositoryRelativePath,
    project.path, project.normalizedPath, project.workspaceKind, project.status,
    action?.id, action?.name, action?.executable, action?.args,
    approval?.actionId, approval?.digest, approval?.executable, approval?.includeAgents,
  ]);
}

export function WorktreeSetupSettings({ project, conversations, disabled, request, save, notice }: Props): React.JSX.Element {
  const active = project.worktreeSetup;
  const actions = project.preferences?.actions ?? noActions;
  const [review, setReview] = useState<Review | null>(null);
  const [changed, setChanged] = useState<"edited" | "removed" | null>(null);
  const select = useRef<HTMLSelectElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const requestRef = useRef(request);
  const last = useRef(active && actions.find(({ id }) => id === active.actionId));
  const action = actions.find(({ id }) => id === review?.actionId);
  const reviewing = review !== null;
  const unresolved = conversations.filter((chat) => chat.projectId === project.id && chat.worktreeSetup);
  const current = Boolean(review && action && review.binding === reviewBinding(project, action.id));
  const preview = review?.preview;
  const canTrust = current && preview && action && preview.actionId === action.id
    && preview.includeAgents === review?.includeAgents;
  useLayoutEffect(() => {
    requestRef.current = request;
  });
  useLayoutEffect(() => {
    if (reviewing) cancel.current?.focus();
    else if (restore.current && !disabled) {
      select.current?.focus();
      restore.current = false;
    }
  }, [reviewing, disabled]);
  useEffect(() => {
    if (active) setChanged(null);
    else if (last.current) {
      const next = actions.find(({ id }) => id === last.current?.id);
      if (!next) setChanged("removed");
      else if (JSON.stringify(next) !== JSON.stringify(last.current)) setChanged("edited");
    }
    last.current = active && actions.find(({ id }) => id === active.actionId);
  }, [active, actions]);
  useEffect(() => {
    const send = requestRef.current;
    if (!review || review.error) return;
    if (!current) {
      setReview((shown) => shown === review
        ? { ...review, preview: undefined, error: "Project settings changed. Review the command again." }
        : shown);
      return;
    }
    if (review.preview || !send) return;
    let live = true;
    const { actionId, includeAgents } = review;
    void send({ type: "worktree.setup.preview", payload: {
      projectId: project.id, expectedUpdatedAt: project.updatedAt, actionId, includeAgents,
    } }).then((result) => {
      if (!live) return;
      if (result.type === "request.error") throw new Error(result.message);
      if (result.type !== "request.result" || result.result.kind !== "worktree.setup.preview"
        || result.result.approval.actionId !== actionId || result.result.approval.includeAgents !== includeAgents) {
        throw new Error("Could not verify this action. Review it again.");
      }
      const preview = result.result.approval;
      setReview((shown) => shown === review ? { ...review, preview } : shown);
    }).catch((failure: unknown) => {
      if (live) setReview((shown) => shown === review
        ? { ...review, error: failure instanceof Error ? failure.message : "Could not verify this action." }
        : shown);
    });
    return () => { live = false; };
  }, [project.id, project.updatedAt, current, review]);
  const close = (): void => {
    restore.current = true;
    setReview(null);
  };
  const open = (actionId: string, includeAgents = false): void => {
    setReview({ actionId, includeAgents, binding: reviewBinding(project, actionId) });
  };
  const configure = async (approval: WorktreeSetupApproval | null): Promise<void> => {
    if (disabled || (approval && !canTrust)) return;
    const ok = await save({ type: "worktree.setup.configure", payload: {
      projectId: project.id, expectedUpdatedAt: project.updatedAt,
      approval: approval && { actionId: approval.actionId, includeAgents: approval.includeAgents, digest: approval.digest },
    } });
    if (ok) close();
    else if (approval && review) {
      setReview((shown) => shown === review
        ? { ...review, preview: undefined, error: "Could not approve this command. Review it again." }
        : shown);
    }
  };
  const description = active
    ? active.includeAgents
      ? "Runs for new worktrees you create and for Full access agents in Build mode."
      : "Runs for new worktrees you create. Agent-created worktrees are excluded."
    : actions.length ? "Choose a saved action to run before the first message." : "Save a project action below to use it here.";
  return <SettingRow id="project-worktree-setup" title="Set up new worktrees" description={description} notice={notice}>
    <div className="worktree-setup-choice">
      {active && !reviewing && <button type="button" aria-label="Review worktree setup" className="secondary-button" disabled={disabled}
        onClick={() => open(active.actionId, active.includeAgents)}>Review</button>}
      <select className="setting-select" ref={select} aria-label="Set up new worktrees"
        value={action?.id ?? active?.actionId ?? ""} disabled={disabled || !actions.length}
        onChange={(event) => {
          const id = event.target.value;
          if (id) open(id, active?.actionId === id && active.includeAgents);
          else if (active) void configure(null);
          else close();
        }}>
        <option value="">None</option>
        {actions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </div>
    {changed && !reviewing && <span role="status" className="worktree-setup-note">{changed === "removed"
      ? "Worktree setup is off because the saved action was removed."
      : "Command changed. Review before it runs again."}</span>}
    {review && <div className="worktree-setup-review" role="group" aria-label="Review worktree setup"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}>
      {!action ? <span role="alert">This action was removed. Select another saved action.</span>
        : !current || review.error ? <span role="alert">{review.error ?? "Project settings changed. Review the command again."}</span>
        : preview && action ? <SetupCommand action={action} approval={preview} />
        : <span role="status">Checking the executable…</span>}
      <div>
        <div className="worktree-setup-risk">Runs as you, once in the root of each new worktree for this project, including Duo. Tools may run code from the checkout.</div>
        Chats wait up to five minutes. Existing worktrees and scheduled tasks are excluded.
      </div>
      <label><input type="checkbox" checked={review.includeAgents} disabled={disabled || !current}
        onChange={(event) => open(review.actionId, event.target.checked)} />
        <span>Also run for agent-created worktrees
          <small>Only when the parent and new chats both use Full access and Build mode.</small>
        </span>
      </label>
      <div className="worktree-setup-actions">
        <button type="button" ref={cancel} className="secondary-button" onClick={close}>Cancel</button>
        {action && (!current || review.error) && <button type="button" className="secondary-button" disabled={disabled}
          onClick={() => { open(action.id, current && review.includeAgents); cancel.current?.focus(); }}>Review again</button>}
        <button type="button" className="primary-button" disabled={disabled || !canTrust}
          onClick={() => { if (preview) void configure(preview); }}>Trust and use</button>
      </div>
    </div>}
    {unresolved.map(({ id, title, worktreeSetup: status }) => status && <div key={id} className="worktree-setup-review">
      <strong>{title}</strong>
      <span>{setupReason(status)}</span>
      <SetupRecovery key={`${status.attempt}:${status.state}`} project={project} conversationId={id} status={status}
        request={disabled ? undefined : request} />
    </div>)}
  </SettingRow>;
}
