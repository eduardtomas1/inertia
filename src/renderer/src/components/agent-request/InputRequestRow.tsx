import { MessageCircleQuestion } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { focusQuestionDrawer, questionDrawerElementId } from "./questionDrawer";
import "./InputRequestRow.css";

export function inputRequestSummary(request: AgentInputRequest): string {
  const first = request.questions[0];
  const subject = first?.header.trim() || first?.question.trim() || "";
  const more = request.questions.length > 1 ? ` · ${request.questions.length} questions` : "";
  return `${subject}${more}`;
}

export function InputRequestRow({ request }: { request: AgentInputRequest }): React.JSX.Element {
  const summary = inputRequestSummary(request);
  return (
    <div
      className="input-request-row"
      role="group"
      aria-label="Input requested"
      data-agent-request-kind="input"
      data-agent-request-state="question-row"
    >
      <MessageCircleQuestion className="input-request-row-icon" size={16} aria-hidden="true" />
      <span className="input-request-row-label">
        <span>Input requested</span>
        {summary && <span className="input-request-row-summary">{summary}</span>}
      </span>
      <button
        type="button"
        className="input-request-row-action"
        aria-controls={questionDrawerElementId(request.id)}
        onClick={() => focusQuestionDrawer(request.id)}
      >
        Answer below
      </button>
    </div>
  );
}
