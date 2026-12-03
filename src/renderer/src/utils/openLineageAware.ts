import type { AppSnapshot, Conversation, ConversationShell } from "@shared/contracts";
import { nearestListedConversationId } from "@shared/conversation-ancestry";
import { isListedConversation } from "@shared/conversation-listing";

import { openPanelTabSurface } from "./closedPanelTabs";
import { delegatedAgentSurface } from "./delegatedAgentPanel";

export function openLineageAware(
  target: Conversation | ConversationShell,
  snapshot: Pick<AppSnapshot, "conversations"> | null | undefined,
  selectConversation: (conversation: Conversation) => void,
): boolean {
  if (isListedConversation(target)) {
    selectConversation(target);
    return true;
  }
  const conversations = snapshot?.conversations ?? [];
  const byId = new Map(conversations.map((item) => [item.id, item]));
  const rootId = nearestListedConversationId(target.id, byId);
  const root = rootId ? byId.get(rootId) : undefined;
  if (!root || root.archivedAt !== null) return false;
  selectConversation(root);
  openPanelTabSurface(root.id, delegatedAgentSurface(target.id));
  return true;
}
