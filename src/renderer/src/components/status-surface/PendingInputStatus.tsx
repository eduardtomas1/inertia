import { MessageCircleQuestion } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { revealAgentInputRequest } from "../../utils/agentInputNavigation";
import { QUESTION_WAITING } from "./requestSummaries";
import { StatusAction, StatusItem } from "./StatusSurface";

export function PendingInputStatus({
  request,
  onReveal,
}: {
  request: AgentInputRequest;
  onReveal: (reveal: () => boolean) => void;
}): React.JSX.Element {
  return (
    <StatusItem
      id={`input:${request.id}`}
      kind="question"
      tone="input"
      icon={<MessageCircleQuestion size={16} />}
      title={request.questions.length === 1 ? QUESTION_WAITING : `${request.questions.length} questions waiting`}
      attributes={{ "data-agent-request-kind": "input", "data-agent-request-state": "pending-input" }}
      actions={(
        <StatusAction emphasis="primary" onClick={() => onReveal(() => revealAgentInputRequest(request.id))}>
          Answer
        </StatusAction>
      )}
    />
  );
}
