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

export function questionStatusId(requestId: string): string {
  return `question:${requestId}`;
}
