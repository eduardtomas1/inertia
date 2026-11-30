import { useEffect } from "react";
import type { AssistantCitation } from "@shared/assistant-citations";
import type { ChatMessage } from "@shared/contracts";
import type { ResponseTimelineItem } from "../../utils/responseTimeline";
import {
  ASSISTANT_CITATION_COPY,
  ASSISTANT_CITATION_FOCUS_EVENT,
  clearAssistantCitationFocus,
  failAssistantCitationFocus,
  pendingAssistantCitationFocus,
  showAssistantCitationNotice,
} from "../../utils/assistantCitationFocus";
import {
  afterTimelineFocusSettles,
  findCitedSource,
  highlightAssistantCitationRange,
} from "../../utils/assistantCitationHighlight";
import { resolveAssistantCitationRange } from "../../utils/assistantTextSelection";
import type { ResponseTimelineProps } from "./types";

const ARRIVAL_WAIT_MS = 6_000;
let cancelArrival: (() => void) | null = null;

function identifies(element: HTMLElement, messageId: string): boolean {
  const { terminalAnswerId, messageSearchId, followUpMessageId, assistantCommentaryId } = element.dataset;
  return terminalAnswerId === messageId
    || messageSearchId === messageId
    || followUpMessageId === messageId
    || assistantCommentaryId === messageId;
}

export function isCitableAssistantMessage(message: Pick<ChatMessage, "role" | "sentToUser">): boolean {
  return message.role === "assistant" || (message.role === "system" && message.sentToUser === true);
}

export function revealAssistantCitationOnArrival(
  citation: AssistantCitation,
  scrollElement: () => HTMLElement | null,
): void {
  cancelArrival?.();
  let cancelSettle: (() => void) | null = null;
  let frame = 0;
  const finish = (): void => {
    document.removeEventListener("focusin", arrive);
    window.clearTimeout(timer);
    if (frame !== 0) window.cancelAnimationFrame(frame);
    frame = 0;
    if (cancelArrival === cancel) cancelArrival = null;
  };
  const watchActiveElement = (): void => {
    frame = 0;
    const active = document.activeElement;
    if (active instanceof HTMLElement && identifies(active, citation.messageId)) {
      arrive({ target: active });
      return;
    }
    frame = window.requestAnimationFrame(watchActiveElement);
  };
  const cancel = (): void => {
    finish();
    cancelSettle?.();
  };
  function arrive(event: Pick<FocusEvent, "target">): void {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !identifies(target, citation.messageId)) return;
    finish();
    cancelSettle = afterTimelineFocusSettles(window, () => {
      const source = target.isConnected ? findCitedSource(target, citation) : null;
      const range = source ? resolveAssistantCitationRange(source, citation) : null;
      if (!source || !range) {
        showAssistantCitationNotice([citation.conversationId], ASSISTANT_CITATION_COPY.changed);
        return;
      }
      highlightAssistantCitationRange(source, range, scrollElement());
    });
  }
  const timer = window.setTimeout(() => {
    finish();
    showAssistantCitationNotice([citation.conversationId], ASSISTANT_CITATION_COPY.couldNotOpen);
  }, ARRIVAL_WAIT_MS);
  document.addEventListener("focusin", arrive);
  cancelArrival = cancel;
  watchActiveElement();
}

export function useAssistantCitationFocus(
  props: Pick<ResponseTimelineProps, "conversationId" | "messages" | "scrollElementRef">,
  timeline: ResponseTimelineItem[],
  beginReaderTimelineNavigation: () => void,
  focusTimelineItem: (index: number, target: { messageId: string; turnId?: string }) => void,
): void {
  const { conversationId, messages, scrollElementRef } = props;
  useEffect(() => {
    const focusCitation = (): void => {
      const citation = pendingAssistantCitationFocus(conversationId);
      if (!citation) return;
      const message = messages.find(({ id, conversationId: owner }) =>
        id === citation.messageId && owner === conversationId);
      if (!message) return;
      if (!isCitableAssistantMessage(message)) {
        failAssistantCitationFocus(conversationId, citation.messageId, "not-assistant");
        return;
      }
      let ownerId: string | undefined;
      const index = timeline.findIndex((item) => {
        const turns = item.kind === "turn" ? [item.turn]
          : item.kind === "compatibility" ? item.compatibility.inferredTurns : [];
        const owner = message.turnId ? turns.find((turn) => turn.id === message.turnId) : undefined;
        if (owner) ownerId = owner.id;
        return owner !== undefined || (item.kind === "compatibility"
          && item.compatibility.messages.some(({ id }) => id === message.id));
      });
      if (index < 0) return;
      clearAssistantCitationFocus(citation);
      beginReaderTimelineNavigation();
      revealAssistantCitationOnArrival(citation, () => scrollElementRef?.current ?? null);
      focusTimelineItem(index, ownerId ? { messageId: message.id, turnId: ownerId } : { messageId: message.id });
    };
    window.addEventListener(ASSISTANT_CITATION_FOCUS_EVENT, focusCitation);
    focusCitation();
    return () => window.removeEventListener(ASSISTANT_CITATION_FOCUS_EVENT, focusCitation);
  }, [beginReaderTimelineNavigation, conversationId, focusTimelineItem, messages, scrollElementRef, timeline]);
}
