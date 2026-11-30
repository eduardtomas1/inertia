import type { ConversationShell } from "./contracts/app";
import { isListedConversation } from "./conversation-listing";

export const MAX_LISTED_ANCESTOR_HOPS = 16;

type LineageShell = Pick<ConversationShell, "id" | "delegatedFrom">;

export function nearestListedConversationId(
  conversationId: string | null,
  conversations: ReadonlyMap<string, LineageShell>,
): string | null {
  if (conversationId === null) return null;
  let current = conversations.get(conversationId);
  if (!current) return conversationId;
  const visited = new Set<string>();
  for (let hops = 0; hops <= MAX_LISTED_ANCESTOR_HOPS; hops += 1) {
    if (isListedConversation(current)) return current.id;
    visited.add(current.id);
    const parentId: string | undefined = current.delegatedFrom?.parentConversationId;
    if (parentId === undefined || visited.has(parentId)) return null;
    const parent = conversations.get(parentId);
    if (!parent) return null;
    current = parent;
  }
  return null;
}
