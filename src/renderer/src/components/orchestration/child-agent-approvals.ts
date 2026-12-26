import type { AgentApprovalRequest } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { delegationTaskRows } from "./delegation-task-rows";

export interface ChildAgentApproval {
  request: AgentApprovalRequest;
  childConversationId: string;
  title: string;
}

export function childAgentApprovals(
  approvals: readonly AgentApprovalRequest[],
  delegation: ConversationDelegation | undefined,
): ChildAgentApproval[] {
  if (approvals.length === 0) return [];
  const children = new Map<string, DelegatedTaskSummary>();
  for (const task of delegationTaskRows(delegation)) {
    if (!children.has(task.childConversationId)) children.set(task.childConversationId, task);
  }
  if (children.size === 0) return [];
  return approvals.flatMap((request) => {
    const task = children.get(request.conversationId);
    return task
      ? [{ request, childConversationId: task.childConversationId, title: task.childTitle?.trim() || task.title }]
      : [];
  });
}
