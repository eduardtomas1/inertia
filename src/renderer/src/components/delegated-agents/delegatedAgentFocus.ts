const FOCUS_EVENT = "inertia:focus-delegated-agent-composer";
const PENDING_FOCUS_MS = 30_000;
const FOCUS_KEEPERS = "[data-delegated-agent-pane], .workspace-panel, .chat-details-card, [data-chat-details-layer]";

interface PendingFocus {
  childConversationId: string;
  host: string;
  requestedAt: number;
  origin: Element | null;
}

let pending: PendingFocus | null = null;
let stopWatching: (() => void) | null = null;

function clearPending(): void {
  pending = null;
  stopWatching?.();
  stopWatching = null;
}

function watchFocusMovement(): void {
  stopWatching?.();
  const onFocusIn = (event: FocusEvent): void => {
    if (event.target instanceof Element && event.target.closest(FOCUS_KEEPERS)) return;
    clearPending();
  };
  const timer = window.setTimeout(() => document.addEventListener("focusin", onFocusIn, true), 0);
  stopWatching = () => {
    window.clearTimeout(timer);
    document.removeEventListener("focusin", onFocusIn, true);
  };
}

export function requestDelegatedAgentComposerFocus(childConversationId: string, host: string): void {
  pending = { childConversationId, host, requestedAt: performance.now(), origin: document.activeElement };
  watchFocusMovement();
  window.dispatchEvent(new CustomEvent<string>(FOCUS_EVENT, { detail: childConversationId }));
}

export function delegatedAgentFocusHost(paneOwner: string, parentConversationId: string | null): string {
  return `${paneOwner}:${parentConversationId ?? ""}`;
}

export function hasDelegatedAgentComposerFocus(childConversationId: string, host: string): boolean {
  if (!pending) return false;
  if (performance.now() - pending.requestedAt > PENDING_FOCUS_MS) {
    clearPending();
    return false;
  }
  return pending.childConversationId === childConversationId && pending.host === host;
}

export function focusMovedSinceRequest(within: Element | null): boolean {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return false;
  if (active === pending?.origin || within?.contains(active)) return false;
  return !active.closest(FOCUS_KEEPERS);
}

export function takeDelegatedAgentComposerFocus(childConversationId: string, host: string): boolean {
  if (!hasDelegatedAgentComposerFocus(childConversationId, host)) return false;
  clearPending();
  return true;
}

export function retireDelegatedAgentComposerFocus(host: string, keepChildConversationId: string | null): void {
  if (pending?.host === host && pending.childConversationId !== keepChildConversationId) clearPending();
}

export function subscribeDelegatedAgentComposerFocus(listener: (childConversationId: string) => void): () => void {
  const handle = (event: Event): void => {
    if (event instanceof CustomEvent && typeof event.detail === "string") listener(event.detail);
  };
  window.addEventListener(FOCUS_EVENT, handle);
  return () => window.removeEventListener(FOCUS_EVENT, handle);
}
