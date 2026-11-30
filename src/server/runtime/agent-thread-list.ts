import type { Conversation, ConversationShell } from "../../shared/contracts";
import { isListedConversation } from "../../shared/conversation-listing";
import type { RuntimeStore } from "../database";
import type { listSchema } from "./agent-thread-tool-definitions";
import type { z } from "zod";

export function listProjectConversations(
  store: RuntimeStore,
  source: Conversation,
  input: z.infer<typeof listSchema>,
  row: (conversation: ConversationShell, managed: boolean) => Record<string, unknown>,
): { conversations: Record<string, unknown>[]; truncated: boolean } {
  const limit = input.limit ?? 10;
  const candidates = store.projectConversations(source.projectId)
    .filter((conversation) => input.includeArchived || conversation.archivedAt === null)
    .filter((conversation) => input.includeDelegated === true || isListedConversation(conversation))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt, "en"))
    .slice(0, limit + 1);
  const conversations = candidates.slice(0, limit).map((conversation) => {
    const listed = row(conversation, store.agentThreadManagement.managedBy(source.id, conversation.id) !== null);
    return conversation.delegatedFrom
      ? { ...listed, delegatedFrom: { parentConversationId: conversation.delegatedFrom.parentConversationId } }
      : listed;
  });
  return { conversations, truncated: candidates.length > limit };
}
