import type { AgentApprovalRequest, AgentInputRequest } from "../../../shared/contracts";
import {
  delegatedTaskViewSchema,
  isTerminalDelegatedDeliveryState,
  type ConversationDelegation,
  type DelegatedTask,
  type DelegatedTaskNeedsAction,
  type DelegatedTaskView,
} from "../../../shared/orchestration-delegation";
import { isAgentTurnTerminalStatus } from "../../../shared/turn-lifecycle";
import { DelegationError, type DelegationRepository } from "../../orchestration-v2/delegation-repository";
import { agentAnswerable } from "../managed-child-questions";

export interface DelegationInteractions {
  approvals: ReadonlyMap<string, AgentApprovalRequest>;
  inputs: ReadonlyMap<string, AgentInputRequest>;
}

export const TASK_RUNNING_WAKE_NEXT =
  "Still running. Its result will continue this chat automatically, so do not wait on it or poll it. Continue other work, and end your turn when none is left.";
export const TASK_NEEDS_USER_NEXT =
  "The delegated chat is waiting for the user. Ask the user to answer in that chat; you cannot answer it.";

export function taskNeedsActionNext(needsAction: DelegatedTaskNeedsAction): string {
  if (needsAction.kind === "question" && needsAction.agentAnswerable) {
    const requestPart = needsAction.requestId ? ` (requestId ${needsAction.requestId})` : "";
    return `The agent asked a question. Answer it with inertia_answer_question${requestPart} if you can; otherwise ask the user to answer in that chat.`;
  }
  return TASK_NEEDS_USER_NEXT;
}

export function activeTaskTurn(delegation: DelegationRepository, task: DelegatedTask): { id: string; runId: string } | null {
  if (task.result) return null;
  const latest = delegation.reads.latestTurn(task.childConversationId);
  if (!latest || isAgentTurnTerminalStatus(latest.status)) return null;
  return delegation.reads.ownsTurn(task, latest.id) ? { id: latest.id, runId: latest.run_id } : null;
}

export function taskNeedsAction(delegation: DelegationRepository, interactions: DelegationInteractions,
  task: DelegatedTask): DelegatedTaskNeedsAction | null {
  const turn = activeTaskTurn(delegation, task);
  if (!turn) return null;
  const child = task.childConversationId;
  for (const input of interactions.inputs.values()) {
    if (input.conversationId === child && input.turnId === turn.id && input.questions.length > 0
      && !input.conversationContextRequest) {
      return {
        kind: "question",
        turnId: turn.id,
        requestId: input.id,
        agentAnswerable: agentAnswerable(input),
      };
    }
  }
  for (const approval of interactions.approvals.values()) {
    if (approval.conversationId === child && approval.turnId === turn.id) {
      return {
        kind: "approval",
        turnId: turn.id,
        requestId: approval.id,
        agentAnswerable: false,
      };
    }
  }
  return null;
}

export function decorateDelegationNeedsAction(delegation: DelegationRepository, interactions: DelegationInteractions,
  detail: ConversationDelegation | undefined): ConversationDelegation | undefined {
  if (!detail?.asParent) return detail;
  return { ...detail, asParent: { ...detail.asParent, tasks: detail.asParent.tasks.map((summary) => {
    const task = summary.status === "running" ? delegation.get(summary.taskId) : null;
    return { ...summary, needsAction: task ? taskNeedsAction(delegation, interactions, task) : null };
  }) } };
}

export function delegatedTaskView(delegation: DelegationRepository, interactions: DelegationInteractions, taskId: string,
  extra: { waitTimedOut?: boolean } = {}): DelegatedTaskView {
  const read = delegation.read(taskId);
  if (!read) throw new DelegationError("not-found", "That delegated task does not exist.");
  const { task } = read;
  const needsAction = taskNeedsAction(delegation, interactions, task);
  const settled = read.status !== "running" || isTerminalDelegatedDeliveryState(task.delivery.state);
  const next = settled ? undefined
    : needsAction ? taskNeedsActionNext(needsAction)
      : task.wakeArmed && task.completionWake !== "never" ? TASK_RUNNING_WAKE_NEXT : undefined;
  return delegatedTaskViewSchema.parse({
    taskId: task.taskId,
    kind: task.kind,
    originalTaskId: task.originalTaskId,
    conversationId: task.childConversationId,
    firstTurnId: task.firstChildTurnId,
    title: task.title,
    status: read.status,
    workState: read.workState,
    needsAction,
    hasPendingChildTurns: read.hasPendingChildTurns,
    result: read.result,
    latest: read.latest,
    route: task.route,
    accessMode: task.accessMode,
    interactionMode: task.interactionMode,
    completionWake: task.completionWake,
    wakeArmed: task.wakeArmed,
    delivery: { state: task.delivery.state, generation: task.delivery.generation },
    cleanup: read.cleanup,
    ...(extra.waitTimedOut === undefined ? {} : { waitTimedOut: extra.waitTimedOut }),
    ...(next ? { next } : {}),
  });
}
