import type { AgentApprovalRequest } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { delegationTaskRows } from "./delegation-model";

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

export function approvalAccessLines(request: AgentApprovalRequest): string[] {
  return [
    request.reason,
    request.cwd && `Location: ${request.cwd}`,
    request.networkScope && `Network: ${request.networkScope.protocol.toUpperCase()} · ${request.networkScope.host}`,
    request.permissionRoots.length > 0
      && `Requested access: ${request.permissionRoots.map(({ access, path }) => `${access}: ${path}`).join(" · ")}`,
  ].filter((line): line is string => Boolean(line));
}

export function approvalDetail(request: AgentApprovalRequest): string | null {
  const detail = request.detail?.trim();
  if (!detail) return null;
  return detail === request.command?.trim() || detail === request.reason?.trim() ? null : detail;
}
