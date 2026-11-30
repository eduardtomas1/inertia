import type { ConversationShell } from "./contracts/app";

export function isListedConversation(conversation: Pick<ConversationShell, "delegatedFrom">): boolean {
  return !conversation.delegatedFrom;
}
