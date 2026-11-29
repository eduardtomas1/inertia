const FOCUS_EVENT = "inertia:focus-delegated-agent-composer";
const PENDING_FOCUS_MS = 5_000;

let pending: { childConversationId: string; requestedAt: number } | null = null;

export function requestDelegatedAgentComposerFocus(childConversationId: string): void {
  pending = { childConversationId, requestedAt: performance.now() };
  window.dispatchEvent(new CustomEvent<string>(FOCUS_EVENT, { detail: childConversationId }));
}

export function takeDelegatedAgentComposerFocus(childConversationId: string): boolean {
  if (!pending) return false;
  const expired = performance.now() - pending.requestedAt > PENDING_FOCUS_MS;
  const matches = pending.childConversationId === childConversationId;
  if (expired || matches) pending = null;
  return matches && !expired;
}

export function subscribeDelegatedAgentComposerFocus(listener: (childConversationId: string) => void): () => void {
  const handle = (event: Event): void => {
    if (event instanceof CustomEvent && typeof event.detail === "string") listener(event.detail);
  };
  window.addEventListener(FOCUS_EVENT, handle);
  return () => window.removeEventListener(FOCUS_EVENT, handle);
}
