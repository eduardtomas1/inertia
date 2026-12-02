import type { ConversationShell } from "./contracts/app";

export function isListedConversation(
  conversation: Pick<ConversationShell, "delegatedFrom"> & {
    relationshipToParent?: "subagent" | null;
  },
): boolean {
  return conversation.relationshipToParent !== "subagent" && !conversation.delegatedFrom;
}
