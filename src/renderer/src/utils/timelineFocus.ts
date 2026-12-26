export const TIMELINE_FOCUS_EVENT = "inertia:timeline-focus";

interface TimelineFocusDetail {
  conversationId: string;
  turnId: string;
}

let pending: { detail: TimelineFocusDetail; expires: number } | null = null;

export function pendingTimelineFocus(conversationId: string): TimelineFocusDetail | null {
  if (pending && pending.expires < performance.now()) pending = null;
  return pending?.detail.conversationId === conversationId ? pending.detail : null;
}

export function clearTimelineFocus(): void { pending = null; }

export function isTimelineFocusDetail(
  value: unknown,
): value is TimelineFocusDetail {
  if (!value || typeof value !== "object") return false;
  const detail = value as Partial<TimelineFocusDetail>;
  return typeof detail.conversationId === "string"
    && detail.conversationId.length > 0
    && detail.conversationId.length <= 1_000
    && typeof detail.turnId === "string"
    && detail.turnId.length > 0
    && detail.turnId.length <= 1_000;
}

export function requestTimelineFocus(detail: TimelineFocusDetail): void {
  pending = { detail, expires: performance.now() + 10_000 };
  window.dispatchEvent(new CustomEvent<TimelineFocusDetail>(
    TIMELINE_FOCUS_EVENT,
    { detail },
  ));
}
