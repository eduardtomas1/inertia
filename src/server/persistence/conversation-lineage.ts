export function listedConversationSql(alias = "conversations"): string {
  return `${alias}.relationship_to_parent IS NULL`;
}
