import { createContext, useContext } from "react";
import { flushSync } from "react-dom";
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

export function useAnsweredInComposer(requestId: string): boolean {
  return useContext(QuestionDrawerContext).has(requestId);
}

export function questionDrawerElementId(requestId: string): string {
  return `agent-input-request-${requestId}`;
}

const expanders = new Map<string, () => void>();

export function registerQuestionDrawerExpander(requestId: string, expand: () => void): () => void {
  expanders.set(requestId, expand);
  return () => {
    if (expanders.get(requestId) === expand) expanders.delete(requestId);
  };
}

export function focusQuestionDrawer(requestId: string): boolean {
  const expand = expanders.get(requestId);
  if (expand) flushSync(expand);
  const drawer = document.getElementById(questionDrawerElementId(requestId));
  if (!drawer) return false;
  const target = drawer.querySelector<HTMLElement>("[data-question-option][tabindex=\"0\"]:not(:disabled)")
    ?? drawer.querySelector<HTMLElement>("[data-question-option]:not(:disabled)")
    ?? drawer.closest(".composer")?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)")
    ?? null;
  target?.focus({ preventScroll: true });
  return target !== null && document.activeElement === target;
}
