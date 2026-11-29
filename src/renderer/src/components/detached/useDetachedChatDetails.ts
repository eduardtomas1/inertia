import { useMemo } from "react";
import type { ConversationShell } from "@shared/contracts";

import type { ChatDetailsSource } from "../workspace-header/details/chatDetailsTypes";
import type { MainWindowTarget } from "../../utils/detachedHandoff";

export function useDetachedChatDetails(
  conversations: readonly ConversationShell[] | undefined,
  openInMain: (target: MainWindowTarget) => void,
): ChatDetailsSource | null {
  return useMemo(() => conversations ? {
    conversations,
    openAgent: (childConversationId: string) => openInMain({ kind: "conversation", conversationId: childConversationId }),
  } : null, [conversations, openInMain]);
}
