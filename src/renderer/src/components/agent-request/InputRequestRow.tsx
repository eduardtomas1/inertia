import { MessageCircleQuestion } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { questionStatusId } from "../../utils/response-timeline/questionStatus";
import { RequestPointerRow } from "./RequestPointerRow";

export function inputRequestSummary(request: AgentInputRequest): string {
  const first = request.questions[0];
  const subject = first?.header.trim() || first?.question.trim() || "";
  const more = request.questions.length > 1 ? ` · ${request.questions.length} questions` : "";
  return `${subject}${more}`;
}

export function InputRequestRow({ request }: { request: AgentInputRequest }): React.JSX.Element {
  return (
    <RequestPointerRow
      name="Input requested"
      icon={<MessageCircleQuestion size={16} />}
      label="Input requested"
      summary={inputRequestSummary(request)}
      action="Answer below"
      statusId={questionStatusId(request.id)}
      kind="input"
      state="question-row"
    />
  );
}
