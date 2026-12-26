import type { AgentApprovalRequest } from "@shared/contracts";
import { approvalSubject } from "../../utils/waitingRequests";
import { RequestPointerRow } from "../agent-request/RequestPointerRow";
import { approvalPresentation, approvalStatusId } from "../status-surface/approvalPresentation";

export function ApprovalRow({ request }: { request: AgentApprovalRequest }): React.JSX.Element {
  const { Icon, label } = approvalPresentation(request);
  return (
    <RequestPointerRow
      name={request.title}
      icon={<Icon size={16} />}
      label={label}
      summary={approvalSubject(request)}
      action="Review below"
      statusId={approvalStatusId(request.id)}
      kind={request.kind}
      state="approval-row"
    />
  );
}
