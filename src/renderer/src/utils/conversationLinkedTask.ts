import type { AppSnapshot } from "@shared/contracts";

export function conversationLinkedTask(
  todos: AppSnapshot["todos"],
  conversationId: string | null,
): { id: string; title: string } | null {
  if (!todos || !conversationId) return null;
  const linked = todos.filter((todo) => todo.conversationId === conversationId);
  const task = linked.find((todo) => todo.completedAt === null) ?? linked[0];
  return task ? { id: task.id, title: task.title } : null;
}
