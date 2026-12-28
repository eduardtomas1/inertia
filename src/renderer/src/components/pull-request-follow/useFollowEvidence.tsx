import { Suspense, useCallback, useEffect, useState } from "react";
import { resultEvent, type CommandRunner } from "../../lib/runtimeCommands";
import { modalIsOpen } from "../../utils/modalIsOpen";
import { lazySurface } from "../lazySurface";
import { failedNotice } from "../surfaceFailure";
import { changeFollow, followUrl, type FollowTarget } from "./followActions";

const Confidence = lazySurface(async () => ({
  default: (await import("../PreMergeConfidenceDialog")).PreMergeConfidenceDialog,
}), failedNotice("Pull request evidence"));

export function useFollowEvidence(target: FollowTarget, returnFocus?: () => void) {
  const { conversationId, projectId, follow, run } = target;
  const { repository, number, repositoryPath } = follow;
  const [dialog, setDialog] = useState<{
    authorityRef: string;
    alertId: string | null;
    restoreFocus: (() => void) | undefined;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ source: FollowTarget["follow"]; message: string; offerGitHub: boolean } | null>(null);
  const source = failure?.source;
  if (source && (source.alertId !== follow.alertId || source.problem !== follow.problem
    || source.lastSuccessfulAt !== follow.lastSuccessfulAt || source.head !== follow.head)) setFailure(null);
  const setError = (message: string | null, offerGitHub = false): void => {
    setFailure(message ? { source: follow, message, offerGitHub } : null);
  };
  useEffect(() => {
    const restoreFocus = dialog?.restoreFocus;
    if (!restoreFocus) return;
    return () => {
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body && !modalIsOpen()) restoreFocus();
      });
    };
  }, [dialog]);

  const runEvidence = useCallback<CommandRunner>(async (key, command, options) => {
    const event = await run(key, command, options);
    if (event.type === "request.result" && event.result.kind === "git.pr.confidence") {
      const { github, state, unavailableReason } = event.result.confidence;
      if (!github && state === "unavailable") {
        throw new Error(unavailableReason ?? "Check GitHub CLI access, then refresh or open the linked PR on GitHub.");
      }
      if (!github || github.number !== number || github.repository.toLowerCase() !== repository.toLowerCase()) {
        throw new Error(`This checkout no longer matches ${repository}#${number}. Open the linked PR on GitHub or switch back to its branch.`);
      }
    }
    return event;
  }, [number, repository, run]);

  const openEvidence = async (restoreFocus = returnFocus): Promise<void> => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const event = resultEvent(await run("git.workspace.refresh", {
        type: "git.workspace.refresh", payload: { projectId, conversationId },
      }, { reportError: false }));
      const authorityRef = event.result.kind === "git.workspace.status"
        ? event.result.status.repositories.find((item) => item.repositoryPath === repositoryPath)?.authorityRef
        : null;
      if (!authorityRef) throw new Error();
      setDialog({ authorityRef, alertId: follow.alertId, restoreFocus });
    } catch {
      setError("This checkout is unavailable. Reopen it or view the PR on GitHub.", true);
    } finally {
      setBusy(false);
    }
  };

  const action = async (choice: "github" | "refresh" | "unfollow" | "acknowledge"): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (choice === "github") {
        await window.inertia.openExternal(followUrl(follow));
        if (follow.alertId) await changeFollow(target, "acknowledge");
      } else {
        await changeFollow(target, choice);
      }
    } catch {
      if (choice === "github") setError("Could not open the linked PR or clear its alert.", true);
      else if (choice === "refresh") {
        if (!follow.problem) setError("Could not refresh this PR. Check your connection and GitHub CLI access, then retry.");
      } else if (choice === "unfollow") setError("Could not remove the PR link. Check your connection and retry.");
      else setError("Could not dismiss this alert. Check your connection and retry.");
    } finally {
      setBusy(false);
    }
  };

  return {
    busy, error: failure?.message, offerGitHub: failure?.offerGitHub, setError, openEvidence, action,
    dialog: dialog && <Suspense fallback={null}>
      <Confidence open projectId={projectId} conversationId={conversationId} repositoryPath={repositoryPath}
        authorityRef={dialog.authorityRef} run={runEvidence} onClose={() => setDialog(null)}
        pullRequestFollow={dialog.alertId === follow.alertId ? follow : { ...follow, alertId: null, alertReason: null }} />
    </Suspense>,
  };
}
