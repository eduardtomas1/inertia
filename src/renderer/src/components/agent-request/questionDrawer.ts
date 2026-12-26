import { createContext } from "react";
import type { AgentInputRequest } from "@shared/contracts";

export function questionDrawerEligible(request: AgentInputRequest): boolean {
  return request.questions.length > 0
    && request.conversationContextRequest === undefined
    && request.questions.every(({ isSecret }) => !isSecret);
}

export function questionDrawerRequests(requests: readonly AgentInputRequest[]): AgentInputRequest[] {
  const active = requests.find(questionDrawerEligible);
  return active ? [active] : [];
}

const NO_DRAWER_REQUESTS: ReadonlySet<string> = new Set();

export const QuestionDrawerContext = createContext<ReadonlySet<string>>(NO_DRAWER_REQUESTS);

export function questionStatusId(requestId: string): string {
  return `question:${requestId}`;
}
