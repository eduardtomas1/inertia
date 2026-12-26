import { secretRequestAnswerable } from "../../utils/response-timeline/secretRequests";
import { loadRequestStatuses } from "./loadRequestStatuses";
import { PendingInputStatus } from "./PendingInputStatus";
import type { RequestStatusesProps } from "./RequestStatuses";
import { approvalSummary, questionSummary, secretSummary, useApprovalEntries, type RequestSummary } from "./requestSummaries";
import { StatusAction, StatusItem } from "./StatusSurface";
import { useDeferred } from "./useDeferred";

export const REQUEST_CONTROLS_FAILED = "The controls did not load.";

function RequestPill({ summary, retry }: { summary: RequestSummary; retry: (() => void) | null }): React.JSX.Element {
  return retry
    ? (
      <StatusItem
        {...summary}
        detail={REQUEST_CONTROLS_FAILED}
        announcement={`${summary.title}. ${REQUEST_CONTROLS_FAILED}`}
        actions={<StatusAction emphasis="primary" onClick={retry}>Try again</StatusAction>}
      />
    )
    : <StatusItem {...summary} busy />;
}

function RequestPills({
  conversationId,
  approvals,
  questions,
  surfaceQuestionIds,
  secret,
  onReveal,
  onSecretRequestCommand,
  retry,
}: RequestStatusesProps & { retry: (() => void) | null }): React.JSX.Element {
  return (
    <>
      {useApprovalEntries(approvals, conversationId).map(({ key, request, source }) => (
        <RequestPill key={key} summary={approvalSummary(request, source)} retry={retry} />
      ))}
      {questions.map((request) => surfaceQuestionIds.has(request.id) && request.questions[0]
        ? <RequestPill key={request.id} summary={questionSummary(request, request.questions[0])} retry={retry} />
        : <PendingInputStatus key={request.id} request={request} onReveal={onReveal} />)}
      {secret && <RequestPill summary={secretSummary(secret, secretRequestAnswerable(onSecretRequestCommand))} retry={retry} />}
    </>
  );
}

export function PendingRequestStatuses(props: RequestStatusesProps): React.JSX.Element {
  const controls = useDeferred(loadRequestStatuses);
  if (controls.state === "ready") return <controls.value.RequestStatuses {...props} />;
  return <RequestPills {...props} retry={controls.state === "failed" ? controls.retry : null} />;
}
