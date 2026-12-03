export const CONVERSATION_DELEGATED_PARENT_SQL =
  "CASE WHEN conversations.relationship_to_parent = 'subagent' THEN conversations.parent_conversation_id END";

export function listedConversationSql(alias = "conversations"): string {
  return `${alias}.relationship_to_parent IS NULL`;
}
