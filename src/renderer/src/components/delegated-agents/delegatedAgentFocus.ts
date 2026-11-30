const FOCUS_EVENT = "inertia:focus-delegated-agent-composer";
const PENDING_FOCUS_MS = 30_000;
const ORIGIN_SCOPES = ".chat-details-card, [data-chat-details-layer], [data-delegated-lineage]";

interface PendingFocus {
  childConversationId: string;
  host: string;
  requestedAt: number;
  origin: Element | null;
  originScope: Element | null;
}

let pending: PendingFocus | null = null;
let stopWatching: (() => void) | null = null;

function clearPending(): void {
  pending = null;
  stopWatching?.();
  stopWatching = null;
}

function keepsFocusRequest(target: Element, request: PendingFocus): boolean {
  if (target === request.origin) return true;
  if (request.originScope?.isConnected && request.originScope.contains(target)) return true;
  return Boolean(target.closest(`[data-panel-host="${request.host}"]`)
    || target.closest(`[data-delegated-agent-pane="${request.childConversationId}"][data-pane-host="${request.host}"]`));
}

function watchFocusMovement(): void {
  stopWatching?.();
  const onFocusIn = (event: FocusEvent): void => {
    if (pending && event.target instanceof Element && keepsFocusRequest(event.target, pending)) return;
    clearPending();
  };
  const timer = window.setTimeout(() => document.addEventListener("focusin", onFocusIn, true), 0);
  stopWatching = () => {
    window.clearTimeout(timer);
    document.removeEventListener("focusin", onFocusIn, true);
  };
}

export function requestDelegatedAgentComposerFocus(childConversationId: string, host: string): void {
  const origin = document.activeElement;
  pending = {
    childConversationId,
    host,
    requestedAt: performance.now(),
    origin,
    originScope: origin?.closest(ORIGIN_SCOPES) ?? null,
  };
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
  if (within?.contains(active)) return false;
  return !pending || !keepsFocusRequest(active, pending);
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
