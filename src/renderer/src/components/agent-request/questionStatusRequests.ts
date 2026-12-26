import { createContext } from "react";
import type { AgentInputRequest } from "@shared/contracts";

export function questionStatusEligible(request: AgentInputRequest): boolean {
  return request.questions.length > 0
    && request.conversationContextRequest === undefined
    && request.questions.every(({ isSecret }) => !isSecret);
}

export function questionStatusRequests(requests: readonly AgentInputRequest[]): AgentInputRequest[] {
  const active = requests.find(questionStatusEligible);
  return active ? [active] : [];
}

const NO_STATUS_QUESTIONS: ReadonlySet<string> = new Set();

export const QuestionStatusContext = createContext<ReadonlySet<string>>(NO_STATUS_QUESTIONS);

export function questionStatusId(requestId: string): string {
  return `question:${requestId}`;
}
