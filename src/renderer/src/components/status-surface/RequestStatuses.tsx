import type { AgentApprovalRequest, AgentInputRequest } from "@shared/contracts";
import type { SecretRequestCommandRunner, SecretRequestMessage } from "../../utils/response-timeline/secretRequests";
import { ApprovalStatus, type RespondToApproval } from "./ApprovalStatus";
import { PendingInputStatus } from "./PendingInputStatus";
import { QuestionStatus } from "./QuestionStatus";
import { useApprovalEntries } from "./requestSummaries";
import { SecretStatus } from "./SecretStatus";
import type { RespondToQuestion } from "./useQuestionStatus";

export interface RequestStatusesProps {
  conversationId: string;
  approvals: readonly AgentApprovalRequest[];
  questions: readonly AgentInputRequest[];
  surfaceQuestionIds: ReadonlySet<string>;
  secret: SecretRequestMessage | null;
  onRespondToApproval: RespondToApproval;
  onRespondToInput: RespondToQuestion;
  onReveal: (reveal: () => boolean) => void;
  onSecretRequestCommand?: SecretRequestCommandRunner;
}

export function RequestStatuses({
  conversationId,
  approvals,
  questions,
  surfaceQuestionIds,
  secret,
  onRespondToApproval,
  onRespondToInput,
  onReveal,
  onSecretRequestCommand,
}: RequestStatusesProps): React.JSX.Element {
  return (
    <>
      {useApprovalEntries(approvals, conversationId).map(({ key, request, source }) => (
        <ApprovalStatus key={key} request={request} source={source} onRespond={onRespondToApproval} />
      ))}
      {questions.map((request) => surfaceQuestionIds.has(request.id)
        ? <QuestionStatus key={request.id} request={request} onRespond={onRespondToInput} />
        : <PendingInputStatus key={request.id} request={request} onReveal={onReveal} />)}
      {secret && (
        <SecretStatus
          key={secret.secretRequest.requestId}
          message={secret}
          onCommand={onSecretRequestCommand}
          onReveal={onReveal}
        />
      )}
    </>
  );
}
