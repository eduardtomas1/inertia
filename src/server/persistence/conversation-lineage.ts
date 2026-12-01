const DELEGATING_OPERATION_SQL = (alias: string) => `
  SELECT agent_thread_operations.source_conversation_id
  FROM agent_thread_operations
  WHERE agent_thread_operations.child_conversation_id = ${alias}.id
    AND agent_thread_operations.tool_name = 'inertia_delegate_task'
    AND agent_thread_operations.status IN ('creating', 'dispatching')
    AND agent_thread_operations.source_conversation_id IS NOT NULL
  ORDER BY agent_thread_operations.created_at ASC, agent_thread_operations.id ASC
  LIMIT 1`;

export const CONVERSATION_DELEGATED_PARENT_SQL = `COALESCE((
  SELECT delegated_tasks.parent_conversation_id
  FROM delegated_tasks
  WHERE delegated_tasks.child_conversation_id = conversations.id
  ORDER BY CASE delegated_tasks.kind WHEN 'original' THEN 0 ELSE 1 END,
    delegated_tasks.created_at ASC,
    delegated_tasks.task_id ASC
  LIMIT 1
), (${DELEGATING_OPERATION_SQL("conversations")}
))`;

export function listedConversationSql(alias = "conversations"): string {
  return `NOT EXISTS (
  SELECT 1 FROM delegated_tasks WHERE delegated_tasks.child_conversation_id = ${alias}.id
) AND NOT EXISTS (${DELEGATING_OPERATION_SQL(alias)}
)`;
}
