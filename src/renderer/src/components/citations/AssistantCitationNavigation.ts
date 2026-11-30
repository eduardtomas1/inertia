import { createContext, useCallback, useContext } from "react";
import type { AssistantCitation } from "@shared/assistant-citations";
import {
  requestAssistantCitationFocus,
  showAssistantCitationNotice,
} from "../../utils/assistantCitationFocus";

export type OpenAssistantCitation = (citation: AssistantCitation) => void;

export const AssistantCitationNavigationContext = createContext<OpenAssistantCitation | null>(null);

export function useOpenAssistantCitation(): OpenAssistantCitation | null {
  return useContext(AssistantCitationNavigationContext);
}

export type OpenAssistantCitationAcrossChats = (
  citation: AssistantCitation,
  origin: string,
  openInPane: ((conversationId: string) => boolean) | undefined,
) => void;

export const AssistantCitationAppNavigationContext = createContext<OpenAssistantCitationAcrossChats | null>(null);

export function useAssistantCitationOpener(
  citingConversationId: string | null,
  openConversation: ((conversationId: string) => boolean) | undefined,
): OpenAssistantCitation {
  const openAcrossChats = useContext(AssistantCitationAppNavigationContext);
  return useCallback((citation: AssistantCitation) => {
    if (!citingConversationId) return;
    if (citation.conversationId === citingConversationId) {
      requestAssistantCitationFocus(citation, citingConversationId);
      return;
    }
    if (openAcrossChats) {
      openAcrossChats(citation, citingConversationId, openConversation);
      return;
    }
    if (!(openConversation?.(citation.conversationId) ?? false)) {
      showAssistantCitationNotice([citingConversationId], "unavailable");
      return;
    }
    requestAssistantCitationFocus(citation, citingConversationId);
  }, [citingConversationId, openAcrossChats, openConversation]);
}
