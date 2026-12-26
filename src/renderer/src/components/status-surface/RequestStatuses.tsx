import type { AgentApprovalRequest, AgentInputRequest } from "@shared/contracts";
import type { SecretRequestCommandRunner, SecretRequestMessage } from "../../utils/response-timeline/secretRequests";
import { ApprovalStatuses, type RespondToApproval } from "./ApprovalStatus";
import { PendingInputStatus } from "./PendingInputStatus";
import { QuestionStatus } from "./QuestionStatus";
import { SecretStatus } from "./SecretStatus";
import type { RespondToQuestion } from "./useQuestionStatus";

export function RequestStatuses({
  approvals,
  delegatedApprovals,
  questions,
  waitingInput,
  secret,
  onRespondToApproval,
  onRespondToInput,
  onRevealInput,
  onSecretRequestCommand,
}: {
  approvals: readonly AgentApprovalRequest[];
  delegatedApprovals: readonly AgentApprovalRequest[] | undefined;
  questions: readonly AgentInputRequest[];
  waitingInput: AgentInputRequest | null;
  secret: SecretRequestMessage | null;
  onRespondToApproval: RespondToApproval;
  onRespondToInput: RespondToQuestion;
  onRevealInput: (reveal: () => boolean) => void;
  onSecretRequestCommand?: SecretRequestCommandRunner;
}): React.JSX.Element {
  return (
    <>
      <ApprovalStatuses owned={approvals} all={delegatedApprovals} onRespond={onRespondToApproval} />
      {questions.map((request) => <QuestionStatus key={request.id} request={request} onRespond={onRespondToInput} />)}
      {waitingInput && <PendingInputStatus request={waitingInput} onReveal={onRevealInput} />}
      {secret && <SecretStatus message={secret} onCommand={onSecretRequestCommand} />}
    </>
  );
}
