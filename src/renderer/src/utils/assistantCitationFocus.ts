import type { AssistantCitation } from "@shared/assistant-citations";

export const ASSISTANT_CITATION_FOCUS_EVENT = "inertia:assistant-citation-focus";
const FOCUS_LIFETIME_MS = 10_000;

export type AssistantCitationNoticeKind =
  | "composerUnavailable"
  | "couldNotOpen"
  | "couldNotLoad"
  | "unavailable"
  | "notAssistant"
  | "changed";

export type AssistantCitationFailure = "load-failed" | "unavailable" | "not-assistant";

export interface AssistantCitationNotice {
  id: number;
  conversationId: string;
  kind: AssistantCitationNoticeKind;
}

let notices: readonly AssistantCitationNotice[] = [];
let nextNoticeId = 1;
const noticeListeners = new Set<() => void>();

function publishNotices(next: readonly AssistantCitationNotice[]): void {
  notices = next;
  for (const listener of noticeListeners) listener();
}

export function subscribeAssistantCitationNotices(listener: () => void): () => void {
  noticeListeners.add(listener);
  return () => noticeListeners.delete(listener);
}

export function readAssistantCitationNotices(): readonly AssistantCitationNotice[] {
  return notices;
}

function mountedViewport(conversationId: string): boolean {
  return [...document.querySelectorAll<HTMLElement>("[data-assistant-citation-viewport]")]
    .some((element) => element.dataset.assistantCitationViewport === conversationId);
}

export function showAssistantCitationNotice(
  conversationIds: readonly string[],
  kind: AssistantCitationNoticeKind,
): void {
  const conversationId = conversationIds.find(mountedViewport) ?? conversationIds[0];
  if (!conversationId) return;
  const notice = { id: nextNoticeId++, conversationId, kind };
  publishNotices([...notices.filter((current) => current.conversationId !== conversationId), notice]);
}

export function dismissAssistantCitationNotice(id: number): void {
  if (notices.some((notice) => notice.id === id)) publishNotices(notices.filter((notice) => notice.id !== id));
}

interface PendingCitationFocus {
  citation: AssistantCitation;
  origin: string;
  expires: number;
  timer: number;
}

let pending: PendingCitationFocus | null = null;

function settle(): void {
  if (!pending) return;
  window.clearTimeout(pending.timer);
  pending = null;
}

export function requestAssistantCitationFocus(citation: AssistantCitation, origin: string): void {
  settle();
  const request: PendingCitationFocus = {
    citation,
    origin,
    expires: Date.now() + FOCUS_LIFETIME_MS,
    timer: 0,
  };
  request.timer = window.setTimeout(() => {
    if (pending !== request) return;
    pending = null;
    showAssistantCitationNotice([citation.conversationId, origin], "couldNotOpen");
  }, FOCUS_LIFETIME_MS);
  pending = request;
  window.dispatchEvent(new Event(ASSISTANT_CITATION_FOCUS_EVENT));
}

export function pendingAssistantCitationFocus(conversationId: string): AssistantCitation | null {
  if (pending && pending.expires < Date.now()) settle();
  return pending?.citation.conversationId === conversationId ? pending.citation : null;
}

export function clearAssistantCitationFocus(citation: AssistantCitation): void {
  if (pending?.citation === citation) settle();
}

export function failAssistantCitationFocus(
  conversationId: string,
  messageId: string,
  failure: AssistantCitationFailure,
): void {
  const request = pending;
  if (!request || request.citation.conversationId !== conversationId || request.citation.messageId !== messageId) return;
  settle();
  showAssistantCitationNotice(
    [conversationId, request.origin],
    failure === "load-failed" ? "couldNotLoad" : failure === "not-assistant" ? "notAssistant" : "unavailable",
  );
}
