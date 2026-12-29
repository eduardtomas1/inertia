import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import type { Project, ServerEvent } from "@shared/contracts";
import { worktreeSetupFailures, type WorktreeSetupStatus } from "@shared/worktree-setup";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { SetupCommand } from "./SetupCommand";
import "./worktreeSetup.css";

export interface SetupTarget {
  project: Project;
  conversationId: string;
  status: WorktreeSetupStatus;
  request?: (command: CommandWithoutId) => Promise<ServerEvent>;
}

export function setupReason(status: WorktreeSetupStatus): string {
  return status.failure ? worktreeSetupFailures[status.failure] : "Waiting for worktree setup.";
}

export function SetupRecovery({ project, conversationId, status, request }: SetupTarget): React.JSX.Element | null {
  if (status.state === "pending") return null;
  if (!request) return <span>Use the main window when connected to manage setup.</span>;
  const approval = project.worktreeSetup;
  const action = approval && approval.digest !== status.digest && status.state === "failed" && project.status === "ready"
    ? project.preferences?.actions.find(({ id }) => id === approval.actionId) : undefined;
  const binding = JSON.stringify([
    project.id, project.repositoryIdentity, project.repositoryRoot, project.normalizedPath,
    conversationId, status.digest, status.attempt, status.state, status.failure, approval, action,
  ]);
  return <RecoveryActions key={binding} project={project} conversationId={conversationId} status={status} request={request}
    updated={approval && action ? { approval, action } : undefined} />;
}

function RecoveryActions({ project, conversationId, status, request, updated }: Required<SetupTarget> & {
  updated?: ComponentProps<typeof SetupCommand>;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const [confirming, setConfirming] = useState<"skip" | "update" | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const skip = useRef<HTMLButtonElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  const restore = useRef<"skip" | "update" | null>(null);
  const { digest, attempt, state, failure } = status;
  const needsCheck = failure === "cleanup" && !checked;
  const blocked = busy || needsCheck;
  useLayoutEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (restore.current) (restore.current === "update" ? review : skip).current?.focus();
    restore.current = null;
  }, [confirming]);
  const decide = async (decision: "skip" | "retry" | "cancel" | "update"): Promise<void> => {
    if (blocked || (decision === "update" && (!updated || confirming !== "update"))) return;
    setBusy(true);
    setError("");
    try {
      const held = { projectId: project.id, conversationId, digest, attempt,
        ...(checked ? { acknowledgedCleanup: true as const } : {}) };
      const result = await request({
        type: "worktree.setup.resolve",
        payload: decision === "update" ? { ...held, decision, approvedDigest: updated!.approval.digest } : { ...held, decision },
      });
      if (result.type === "request.error") throw new Error(result.message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The setup request failed. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const cancelReview = (): void => {
    if (busy) return;
    restore.current = confirming;
    setConfirming(null);
    setError("");
  };
  return <div className="worktree-setup-actions" onKeyDown={(event) => {
    if (event.key === "Escape" && confirming) {
      event.preventDefault();
      event.stopPropagation();
      cancelReview();
    }
  }}>
    {state === "running" ? <button type="button" className="secondary-button" disabled={busy}
      onClick={() => void decide("cancel")}>Stop</button> : confirming ? <>
      {confirming === "update" && updated ? <>
        <span>Run this newly approved command in the existing worktree? Some steps may have already run.</span>
        <SetupCommand {...updated} />
      </> : <span>Use this worktree as it is? Some setup steps may be incomplete.</span>}
      <button type="button" className="secondary-button" ref={cancel} disabled={busy} onClick={cancelReview}>Cancel</button>
      <button type="button" className="primary-button" disabled={blocked}
        onClick={() => void decide(confirming)}>{confirming === "update" ? "Run updated setup" : "Use this worktree"}</button>
    </> : <>
      {failure === "cleanup" && <label><input type="checkbox" checked={checked} disabled={busy}
        onChange={(event) => setChecked(event.target.checked)} />I checked that all setup processes stopped</label>}
      <button type="button" className="secondary-button" disabled={blocked} ref={skip}
        onClick={() => setConfirming("skip")}>Continue without setup</button>
      {updated && <button type="button" className="primary-button" ref={review} disabled={blocked}
        onClick={() => setConfirming("update")}>Review updated setup</button>}
      {project.worktreeSetup?.digest === digest && <button className="primary-button" type="button" disabled={blocked}
        onClick={() => void decide("retry")}>Retry</button>}
    </>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
