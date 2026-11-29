import { useMemo } from "react";
import type { ConversationShell } from "@shared/contracts";
import type { ConversationDelegation } from "@shared/orchestration-delegation";

import type { ChatDetailsSource } from "../workspace-header/details/chatDetailsTypes";
import type { OpenDelegatedAgent } from "../orchestration/delegated-agents-contract";
import type { MainWindowTarget } from "../../utils/detachedHandoff";

export const DETACHED_PANEL_UNAVAILABLE_REASON = "Open this chat in the main window to open its agents in the side panel.";

export interface DetachedDelegatedAgents {
  details: ChatDetailsSource | null;
  opener: { openAgent: OpenDelegatedAgent; panelUnavailableReason: string };
}

export function useDetachedChatDetails(
  conversations: readonly ConversationShell[] | undefined,
  delegation: ConversationDelegation | null | undefined,
  openInMain: (target: MainWindowTarget) => void,
): DetachedDelegatedAgents {
  const opener = useMemo(() => ({
    openAgent: (childConversationId: string) => openInMain({ kind: "conversation", conversationId: childConversationId }),
    panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON,
  }), [openInMain]);
  const details = useMemo(() => conversations ? {
    conversations,
    openAgent: opener.openAgent,
    panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON,
    ...(delegation ? { delegation } : {}),
  } : null, [conversations, delegation, opener]);
  return useMemo(() => ({ details, opener }), [details, opener]);
}
