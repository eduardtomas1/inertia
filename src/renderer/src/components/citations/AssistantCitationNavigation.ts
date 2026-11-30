import { createContext, useCallback, useContext } from "react";
import type { AssistantCitation } from "@shared/assistant-citations";
import {
  ASSISTANT_CITATION_COPY,
  requestAssistantCitationFocus,
  showAssistantCitationNotice,
} from "../../utils/assistantCitationFocus";

export type OpenAssistantCitation = (citation: AssistantCitation) => void;

export const AssistantCitationNavigationContext = createContext<OpenAssistantCitation | null>(null);

export function useOpenAssistantCitation(): OpenAssistantCitation | null {
  return useContext(AssistantCitationNavigationContext);
}

export function useAssistantCitationOpener(
  citingConversationId: string | null,
  openConversation: ((conversationId: string) => boolean) | undefined,
): OpenAssistantCitation {
  return useCallback((citation: AssistantCitation) => {
    if (!citingConversationId) return;
    if (citation.conversationId !== citingConversationId && !(openConversation?.(citation.conversationId) ?? false)) {
      showAssistantCitationNotice([citingConversationId], ASSISTANT_CITATION_COPY.unavailable);
      return;
    }
    requestAssistantCitationFocus(citation, citingConversationId);
  }, [citingConversationId, openConversation]);
}
