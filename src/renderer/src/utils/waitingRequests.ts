import { useCallback, useSyncExternalStore } from "react";
import type { AgentApprovalRequest, AgentInputRequest } from "@shared/contracts";

import type { PendingInteractionSource, PendingInteractionStore } from "./pendingInteractionStore";

export interface WaitingRequests extends PendingInteractionSource {
  subscribe: (listener: () => void) => () => void;
}

const MAX_WAITING_TEXT_LENGTH = 160;

function oneLine(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/gu, " ").trim();
  if (!text) return null;
  return text.length > MAX_WAITING_TEXT_LENGTH ? `${text.slice(0, MAX_WAITING_TEXT_LENGTH - 1)}…` : text;
}

export function approvalSubject(request: Pick<AgentApprovalRequest, "command" | "title">): string {
  return request.command?.trim() || request.title;
}

export function approvalWaitingText(request: Pick<AgentApprovalRequest, "command" | "title">): string | null {
  return oneLine(approvalSubject(request));
}

export function inputWaitingText(request: Pick<AgentInputRequest, "questions">): string | null {
  const first = request.questions[0];
  return oneLine(first?.question) ?? oneLine(first?.header);
}

export function waitingText(
  source: PendingInteractionSource,
  conversationIds: readonly string[],
): string | null {
  for (const conversationId of conversationIds) {
    for (const request of source.approvals()) {
      if (request.conversationId !== conversationId) continue;
      const text = approvalWaitingText(request);
      if (text) return text;
    }
  }
  for (const conversationId of conversationIds) {
    for (const request of source.inputs()) {
      if (request.conversationId !== conversationId) continue;
      const text = inputWaitingText(request);
      if (text) return text;
    }
  }
  return null;
}

let windowStore: PendingInteractionStore | null = null;
const windowListeners = new Set<() => void>();

function notifyWindowListeners(): void {
  for (const listener of windowListeners) listener();
}

export function provideWindowPendingInteractions(store: PendingInteractionStore): () => void {
  windowStore = store;
  const unsubscribe = store.subscribe(notifyWindowListeners);
  notifyWindowListeners();
  return () => {
    unsubscribe();
    if (windowStore !== store) return;
    windowStore = null;
    notifyWindowListeners();
  };
}

function subscribeWindow(listener: () => void): () => void {
  windowListeners.add(listener);
  return () => {
    windowListeners.delete(listener);
  };
}

export const windowWaitingRequests: WaitingRequests = {
  subscribe: subscribeWindow,
  approvals: () => windowStore?.approvals() ?? [],
  inputs: () => windowStore?.inputs() ?? [],
};

export function useWaitingText(
  requests: WaitingRequests,
  conversationIds: readonly string[],
  enabled: boolean,
): string | null {
  const subscribe = useCallback((listener: () => void) => requests.subscribe(listener), [requests]);
  return useSyncExternalStore(
    subscribe,
    () => (enabled ? waitingText(requests, conversationIds) : null),
    () => null,
  );
}
