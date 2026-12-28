import { GitPullRequest } from "lucide-react";

import { requestComposerPrefill } from "../../utils/composerPrefill";
import { StatusAction, StatusItem, useStatusReturnFocus } from "../status-surface/StatusSurface";
import { followUrl, type FollowTarget } from "./followActions";
import { useFollowEvidence } from "./useFollowEvidence";

export default function PullRequestNotice(target: FollowTarget): React.JSX.Element {
  const { follow, conversationId } = target;
  const returnFocus = useStatusReturnFocus();
  const { action, openEvidence, dialog, error, offerGitHub, setError, busy } = useFollowEvidence(target, returnFocus);
  const draft = (): void => {
    if (busy) return;
    const received = requestComposerPrefill({
      conversationId,
      text: `Please investigate the blockers on ${followUrl(follow)} at ${follow.head}. Check the latest required checks, reviews and merge conflicts. Explain what needs attention before making changes or posting anything.`,
    });
    setError(received ? null : "Open this chat’s message box to draft a request.");
  };
  return <>
    {follow.alertId && <StatusItem
      id={`pull-request-${follow.alertId}`}
      kind="notice"
      tone="attention"
      icon={<GitPullRequest size={14} />}
      title={`PR #${follow.number} · ${follow.alertReason}`}
      detail={error}
      busy={busy}
      actions={<>
        <StatusAction aria-disabled={busy} onClick={() => void openEvidence()}>View evidence</StatusAction>
        {offerGitHub && <StatusAction aria-disabled={busy} onClick={() => void action("github")}>Open on GitHub</StatusAction>}
        <StatusAction emphasis="quiet" aria-disabled={busy} onClick={draft}>Draft request</StatusAction>
      </>}
      dismiss={{ label: "Dismiss pull request alert", onDismiss: () => void action("acknowledge") }}
    />}
    {dialog}
  </>;
}
