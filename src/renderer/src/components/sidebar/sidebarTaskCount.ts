import type { ConversationShell } from "@shared/contracts";
import { listedConversations } from "@shared/conversation-listing";
import type { Todo } from "@shared/todos";

import type { SidebarThreadView } from "../../utils/sidebarModel";
import { deriveTaskStatus } from "../tasks/taskStatus";

export function tasksNeedingYou(input: {
  todos: readonly Todo[] | undefined;
  conversations: readonly ConversationShell[];
  threadViews: ReadonlyMap<string, Pick<SidebarThreadView, "status">>;
  projectIds: ReadonlySet<string> | null;
  now: number;
}): number {
  if (!input.todos?.length) return 0;
  const shells = new Map(listedConversations(input.conversations).map((conversation) => [conversation.id, conversation]));
  return input.todos.filter((todo) => {
    if (todo.completedAt !== null || todo.conversationId === null) return false;
    if (input.projectIds && todo.projectId !== null && !input.projectIds.has(todo.projectId)) return false;
    return deriveTaskStatus({
      todo,
      status: input.threadViews.get(todo.conversationId)?.status ?? null,
      shell: shells.get(todo.conversationId) ?? null,
      now: input.now,
      starting: false,
    }).bucket === "needs-you";
  }).length;
}

export function sidebarTasksLabel(count: number): string {
  return count > 0 ? `Tasks, ${count} need${count === 1 ? "s" : ""} you` : "Tasks";
}
