import type { AssistantCitation } from "@shared/assistant-citations";
import type { GroupContextDraftResult } from "@shared/conversation-group-context-schemas";
import type { AssistantCitationSourceAnchor } from "./assistantTextSelection";

export const COMPOSER_PREFILL_EVENT = "inertia:composer-prefill";

export interface ComposerPrefillDetail {
  conversationId: string;
  text: string;
}

/** Shown when no message box for the chat is open to receive the text. */
export const COMPOSER_PREFILL_UNAVAILABLE =
  "Open this chat's message box to add the selection.";

interface ComposerPrefillTarget {
  /** Read at delivery time: a message box can switch chats while mounted. */
  conversationId(): string;
  receive(text: string): void;
  receiveGroupDraft?(draft: GroupContextDraftResult): GroupDraftDelivery;
  receiveReviewDraft?(draft: ComposerPrefillDetail): GroupDraftDelivery;
  receiveCitation?(citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor | null): boolean;
}

const targets: ComposerPrefillTarget[] = [];
const mounting = new Set<() => void>();
export type GroupDraftDelivery = "inserted" | "changed" | "busy" | "too-long" | "unavailable";

function currentTarget(conversationId: string): ComposerPrefillTarget | undefined {
  for (let index = targets.length - 1; index >= 0; index -= 1) {
    const target = targets[index]!;
    if (target.conversationId() === conversationId) return target;
  }
  return undefined;
}

/** The most recently mounted message box showing a chat receives prefilled text. */
export function registerComposerPrefillTarget(target: ComposerPrefillTarget): () => void {
  targets.push(target);
  for (const ready of mounting) ready();
  return () => {
    const index = targets.lastIndexOf(target);
    if (index >= 0) targets.splice(index, 1);
  };
}

export function waitForGroupComposer(conversationId: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (ready: boolean): void => {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      mounting.delete(check);
      resolve(ready);
    };
    const cancel = (): void => finish(false);
    const check = (): void => {
      if (currentTarget(conversationId)?.receiveGroupDraft) finish(true);
    };
    const timeout = window.setTimeout(cancel, 5_000);
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    mounting.add(check);
    check();
  });
}

export function insertGroupDraft(draft: GroupContextDraftResult): GroupDraftDelivery {
  return currentTarget(draft.target.conversationId)?.receiveGroupDraft?.(draft) ?? "unavailable";
}

export function insertReviewDraft(draft: ComposerPrefillDetail): GroupDraftDelivery {
  return currentTarget(draft.conversationId)?.receiveReviewDraft?.(draft) ?? "unavailable";
}

/**
 * Adds text to the chat's open message box and reports whether one received
 * it. Callers keep their selection when nothing did. The window event stays
 * as a notification for observers; it never delivers the text itself.
 */
export function requestComposerPrefill(detail: ComposerPrefillDetail): boolean {
  const target = typeof detail.text === "string" ? currentTarget(detail.conversationId) : undefined;
  window.dispatchEvent(new CustomEvent<ComposerPrefillDetail>(
    COMPOSER_PREFILL_EVENT,
    { detail },
  ));
  if (!target) return false;
  target.receive(detail.text);
  return true;
}

export function requestComposerCitation(detail: {
  conversationId: string;
  citation: AssistantCitation;
  sourceAnchor: AssistantCitationSourceAnchor | null;
}): boolean {
  const target = currentTarget(detail.conversationId);
  return target?.receiveCitation?.(detail.citation, detail.sourceAnchor) ?? false;
}
