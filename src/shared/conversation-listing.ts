import type { ConversationShell } from "./contracts/app";

type ListedConversationCandidate = {
  delegatedFrom?: ConversationShell["delegatedFrom"];
  relationshipToParent?: "subagent" | null;
};

export function isListedConversation(
  conversation: ListedConversationCandidate,
): boolean {
  return conversation.relationshipToParent !== "subagent" && !conversation.delegatedFrom;
}

export function listedConversations<T extends ListedConversationCandidate>(
  source: { readonly conversations: readonly T[] } | readonly T[] | null | undefined,
): T[] {
  if (!source) return [];
  const items = Array.isArray(source)
    ? source
    : (source as { readonly conversations: readonly T[] }).conversations;
  return items.filter(isListedConversation);
}
