import { useId, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { revealSecretRequest } from "../../utils/agentInputNavigation";
import {
  secretDeclineFailureMessage,
  secretRequestAccess,
  secretRequestFootnote,
  secretSaveFailureMessage,
  secretValueIssue,
} from "../../utils/response-timeline/secretRequestForm";
import {
  agentSecretSaver,
  secretRequestElementId,
  type SecretRequestCommandRunner,
  type SecretRequestMessage,
} from "../../utils/response-timeline/secretRequests";
import { TooltipText } from "../TooltipText";
import { PendingSecretForm, type SecretFormBusy } from "./PendingSecretForm";
import { secretSummary } from "./requestSummaries";
import { StatusAction, StatusItem, useStatusAnswersWait } from "./StatusSurface";

export function SecretStatus({
  message,
  onCommand,
  onReveal,
}: {
  message: SecretRequestMessage;
  onCommand?: SecretRequestCommandRunner;
  onReveal: (reveal: () => boolean) => void;
}): React.JSX.Element {
  const reference = message.secretRequest;
  const { requestId } = reference;
  const titleId = useId();
  const draft = useRef("");
  const answering = useRef(false);
  const [filled, setFilled] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState<SecretFormBusy>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = useStatusAnswersWait();
  const [settled, setSettled] = useState(0);
  const save = agentSecretSaver();
  if (!onCommand || !save) {
    return (
      <StatusItem
        {...secretSummary(message, false)}
        actions={(
          <StatusAction
            emphasis="primary"
            aria-controls={secretRequestElementId(requestId)}
            onClick={() => onReveal(() => revealSecretRequest(requestId))}
          >
            View request
          </StatusAction>
        )}
      />
    );
  }
  const answer = async (kind: Exclude<SecretFormBusy, null>, operation: () => Promise<unknown>, failure: (error: unknown) => string): Promise<void> => {
    if (answering.current || waiting) return;
    answering.current = true;
    setBusy(kind);
    setError(null);
    try {
      await operation();
      draft.current = "";
      setFilled(false);
      setRevealed(false);
      setSettled((count) => count + 1);
    } catch (caught) {
      setError(failure(caught));
    } finally {
      answering.current = false;
      setBusy(null);
    }
  };
  const submit = (): void => {
    const secret = draft.current.trim();
    if (!secret || answering.current || waiting) return;
    const issue = secretValueIssue(draft.current);
    if (issue) {
      setError(issue);
      return;
    }
    void answer("saving", () => save({ conversationId: message.conversationId, requestId, secret }), secretSaveFailureMessage);
  };
  const decline = (): void => {
    void answer("declining", () => onCommand("secret-request.decline", {
      type: "secret-request.decline",
      payload: { conversationId: message.conversationId, requestId },
    }), secretDeclineFailureMessage);
  };
  return (
    <StatusItem
      {...secretSummary(message, true)}
      defaultExpanded
      expandOn={error}
      busy={busy !== null}
      footer={(
        <PendingSecretForm
          reference={reference}
          titleId={titleId}
          draft={draft}
          revision={settled}
          filled={filled}
          revealed={revealed}
          busy={busy}
          waiting={waiting}
          error={error}
          onDraftChange={(value) => {
            draft.current = value;
            setFilled(value.trim() !== "");
            setError(null);
          }}
          onRevealedChange={setRevealed}
          onSubmit={submit}
          onDecline={decline}
        />
      )}
    >
      <div className="status-panel-heading">
        <h3 id={titleId} className="status-panel-title">{reference.title}</h3>
        <TooltipText className="status-panel-note" tooltip={secretRequestFootnote(reference.ttlHours)}>
          <ShieldCheck size={14} aria-hidden="true" />
          {secretRequestAccess(reference.ttlHours)}
        </TooltipText>
      </div>
      <p id={`${titleId}-description`} className="status-panel-text">{reference.description}</p>
    </StatusItem>
  );
}
