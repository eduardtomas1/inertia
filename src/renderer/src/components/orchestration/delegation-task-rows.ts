import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";

export function delegationTaskRows(delegation: ConversationDelegation | undefined): DelegatedTaskSummary[] {
  const byId = new Map<string, DelegatedTaskSummary>();
  for (const task of delegation?.asParent?.tasks ?? []) {
    const known = byId.get(task.taskId);
    if (!known || known.updatedAt.localeCompare(task.updatedAt, "en") <= 0) byId.set(task.taskId, task);
  }
  return [...byId.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt, "en")
    || left.taskId.localeCompare(right.taskId, "en"));
}
