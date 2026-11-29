export const CONVERSATION_DELEGATED_PARENT_SQL = `(
  SELECT delegated_tasks.parent_conversation_id
  FROM delegated_tasks
  WHERE delegated_tasks.child_conversation_id = conversations.id
  ORDER BY CASE delegated_tasks.kind WHEN 'original' THEN 0 ELSE 1 END,
    delegated_tasks.created_at ASC,
    delegated_tasks.task_id ASC
  LIMIT 1
)`;

export const CONVERSATION_IS_LISTED_SQL = `NOT EXISTS (
  SELECT 1 FROM delegated_tasks WHERE delegated_tasks.child_conversation_id = conversations.id
)`;
