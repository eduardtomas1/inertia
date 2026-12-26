import { MessageCircleQuestion } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { revealAgentInputRequest } from "../../utils/agentInputNavigation";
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
      tone="attention"
      icon={<MessageCircleQuestion size={16} />}
      title="Agent needs your answer"
      detail={request.questions.length === 1 ? "1 question is waiting" : `${request.questions.length} questions are waiting`}
      attributes={{ "data-agent-request-kind": "input", "data-agent-request-state": "pending-input" }}
      actions={(
        <StatusAction emphasis="primary" onClick={() => onReveal(() => revealAgentInputRequest(request.id))}>
          Answer
        </StatusAction>
      )}
    />
  );
}
