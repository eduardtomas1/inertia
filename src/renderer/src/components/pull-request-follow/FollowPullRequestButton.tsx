import { Eye, EyeOff, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { GitPreMergeConfidence } from "@shared/contracts";
import type { PullRequestFollow } from "@shared/pull-request-follow";
import type { CommandRunner } from "../../lib/runtimeCommands";
import { HintButton } from "../HintButton";
import { changeFollow, followUrl } from "./followActions";

interface Props {
  projectId: string;
  conversationId: string;
  repositoryPath: string;
  authorityRef: string;
  run: CommandRunner;
  confidence: GitPreMergeConfidence | null;
  stale: boolean;
  follow?: PullRequestFollow;
  setError(message: string | null): void;
}

export function FollowPullRequestButton({
  projectId, conversationId, repositoryPath, authorityRef, run, confidence, stale, follow, setError,
}: Props): React.JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const openedAlert = useRef(follow?.alertId);
  const github = confidence?.github;
  const matches = Boolean(github && follow && follow.number === github.number
    && follow.repository.toLowerCase() === github.repository.toLowerCase());

  useEffect(() => {
    if (!matches || stale || !follow?.alertId || openedAlert.current !== follow.alertId
      || github?.state !== "OPEN" || github.head !== follow.head || confidence?.state !== "ready"
      || confidence.requiredChecks.state === "unknown" || confidence.reviewThreadsTruncated) return;
    openedAlert.current = null;
    void changeFollow({ projectId, conversationId, follow, run }, "acknowledge")
      .catch(() => {
        openedAlert.current = follow.alertId;
        setError("Could not dismiss this alert. Check your connection and refresh the evidence.");
      });
  }, [confidence, conversationId, follow, github, matches, projectId, run, setError, stale]);

  if (!follow && !github) return null;
  const reason = follow ? null
    : stale ? "Refresh the evidence before following this pull request."
    : github?.state !== "OPEN" ? "Only open pull requests can be followed."
    : confidence?.identity.state !== "exact" || confidence.local.head !== github.head
      ? "Check out this pull request’s current commit, then refresh the evidence."
      : null;
  const toggle = async (): Promise<void> => {
    if (busy || reason) return;
    setBusy(true);
    setError(null);
    try {
      if (follow) await changeFollow({ projectId, conversationId, follow, run }, "unfollow");
      else if (github) await run("git.pr.follow", {
        type: "git.pr.follow",
        payload: {
          action: "follow", projectId, conversationId, repositoryPath, authorityRef,
          expected: { host: "github.com", repository: github.repository, number: github.number, head: github.head },
        },
      }, { reportError: false });
    } catch (error) {
      setError(error instanceof Error ? error.message : "The pull request link could not be updated. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  };
  return <>
    {follow && (!github || stale) && <button type="button" className="secondary-button"
      onClick={() => void window.inertia.openExternal(followUrl(follow)).catch(() => setError("Could not open GitHub."))}>
      <ExternalLink size={14} aria-hidden="true" />Open PR #{follow.number}
    </button>}
    <HintButton type="button" className="secondary-button" aria-busy={busy || undefined}
      aria-disabled={Boolean(reason) || busy || undefined} hint={reason ?? (follow
        ? `Linked to ${follow.repository}#${follow.number} in this chat`
        : "Show new review requests, failed required checks and conflicts in Needs you.")}
      onClick={() => void toggle()}>
      {follow ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
      {follow ? `${follow.state === "open" ? "Stop following" : "Remove link to"} #${follow.number}` : "Follow this PR"}
    </HintButton>
  </>;
}
