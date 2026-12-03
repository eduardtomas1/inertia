import type { Conversation, ServerEvent } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";
import type { ObservedChildThread, ObservedChildUsage } from "@shared/observed-child-thread";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { agentRequestProviderName } from "../../utils/agentInput";

export type DelegationCommand = Extract<CommandWithoutId, {
  type: "delegation.task.cancel" | "delegation.delivery.dismiss" | "delegation.delivery.send" | "delegation.wake.set"
    | "delegation.task.read" | "observed-child.read" | "agent.subagent.stop" | "agent.stop";
}>;
export type DelegationCommandRunner = (key: string, command: DelegationCommand,
  options?: { reportError?: boolean }) => Promise<ServerEvent>;
export type ObservedChildCommandRunner = DelegationCommandRunner;

export type DelegatedAgentCommandType = "agent.stop" | "agent.approval.respond" | "agent.input.respond" | "delegation.task.read"
  | "delegation.task.cancel" | "delegation.delivery.send" | "delegation.delivery.dismiss" | "delegation.wake.set"
  | "agent.subagent.stop" | "observed-child.read";

export interface DelegationActions {
  conversationId: string;
  run: DelegationCommandRunner | undefined;
  openConversation: ((conversationId: string) => boolean) | undefined;
  allowedCommands?: readonly DelegatedAgentCommandType[] | undefined;
}

type RequestResultKind = Extract<ServerEvent, { type: "request.result" }>["result"]["kind"];

const EXPECTED_RESPONSES: Record<DelegatedAgentCommandType, "request.ok" | RequestResultKind | null> = {
  "agent.stop": "request.ok",
  "agent.approval.respond": null,
  "agent.input.respond": null,
  "delegation.task.read": "delegation.task",
  "delegation.task.cancel": "delegation.task.cancel",
  "delegation.delivery.send": "delegation.delivery",
  "delegation.delivery.dismiss": "delegation.delivery",
  "delegation.wake.set": "delegation.task",
  "agent.subagent.stop": "request.ok",
  "observed-child.read": "observed-child.read",
};

export function delegatedCommandSucceeded(type: DelegationCommand["type"], response: ServerEvent): boolean {
  const expected = (EXPECTED_RESPONSES as Partial<Record<DelegationCommand["type"], string | null>>)[type];
  if (!expected) return false;
  if (expected === "request.ok") return response.type === "request.ok";
  return response.type === "request.result" && response.result.kind === expected;
}

export function canRunDelegatedCommand(actions: Pick<DelegationActions, "run" | "allowedCommands">, type: DelegatedAgentCommandType): boolean {
  return Boolean(actions.run) && (!actions.allowedCommands || actions.allowedCommands.includes(type));
}

export interface DelegationSurface extends DelegationActions {
  delegation: ConversationDelegation | undefined;
  conversations: readonly Pick<Conversation, "id" | "title">[] | undefined;
}

export type ChipTone = "working" | "attention" | "ready" | "settled";
export interface TaskChip { label: string; tone: ChipTone }

const RESULT_LABELS: Record<string, string> = {
  completed: "Completed", failed: "Failed", cancelled: "Cancelled", interrupted: "Interrupted", running: "Running",
};

export function taskOutcomeLabel(status: DelegatedTaskSummary["status"]): string {
  return RESULT_LABELS[status] ?? status;
}

export function isUndelivered(task: Pick<DelegatedTaskSummary, "status" | "delivery">): boolean {
  const state = task.delivery.state;
  return task.status !== "running" && (state === null || state === "pending");
}

export function isDeliverable(task: Pick<DelegatedTaskSummary, "status" | "delivery" | "resultTurnId">): boolean {
  return isUndelivered(task) && task.resultTurnId !== null;
}

export function isResendable(task: Pick<DelegatedTaskSummary, "status" | "delivery" | "resultTurnId">): boolean {
  return task.status !== "running" && task.resultTurnId !== null && task.delivery.state === "disposed";
}

const NEEDS_YOU: Record<NonNullable<DelegatedTaskSummary["needsAction"]>["kind"], string> = {
  question: "Needs your answer", approval: "Needs your approval",
};

export function taskChip(task: Pick<DelegatedTaskSummary, "status" | "workState" | "delivery" | "needsAction">): TaskChip {
  if (task.status === "running") {
    if (task.needsAction) return { label: NEEDS_YOU[task.needsAction.kind], tone: "attention" };
    if (task.workState === "waiting_for_children") return { label: "Waiting for its own agents", tone: "working" };
    return { label: "Working", tone: "working" };
  }
  const state = task.delivery.state;
  if (state === "delivered" || state === "acknowledged") return { label: "Delivered", tone: "settled" };
  if (state === "disposed") return { label: "Dismissed", tone: "settled" };
  return { label: "Result ready", tone: "ready" };
}

export function wakeLabel(task: Pick<DelegatedTaskSummary, "completionWake" | "wakeArmed">): string {
  if (task.completionWake === "never") return "No automatic continue";
  return task.wakeArmed ? "Will continue this chat" : "Waits for you";
}

export function wakeAdjustable(task: Pick<DelegatedTaskSummary, "completionWake" | "status" | "delivery">): boolean {
  return task.completionWake !== "never" && (task.status === "running" || isUndelivered(task));
}

export function routeLabel(route: DelegatedTaskSummary["route"]): string {
  const model = route.modelId === "provider-default" ? null : route.modelId;
  return [agentRequestProviderName(route.providerId), model, route.reasoningEffort].filter(Boolean).join(" · ");
}

export function delegationTaskRows(delegation: ConversationDelegation | undefined): DelegatedTaskSummary[] {
  const byId = new Map<string, DelegatedTaskSummary>();
  for (const task of delegation?.asParent?.tasks ?? []) {
    const known = byId.get(task.taskId);
    if (!known || known.updatedAt.localeCompare(task.updatedAt, "en") <= 0) byId.set(task.taskId, task);
  }
  return [...byId.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt, "en")
    || left.taskId.localeCompare(right.taskId, "en"));
}

const NO_TURN_TASKS: readonly DelegatedTaskSummary[] = [];

export function turnDelegatedTasks(delegation: ConversationDelegation | undefined, turnId: string): readonly DelegatedTaskSummary[] {
  const tasks = delegationTaskRows(delegation).filter(({ sourceTurnId }) => sourceTurnId === turnId);
  return tasks.length === 0 ? NO_TURN_TASKS : tasks.reverse();
}

export function delegatedTaskCounts(delegation: ConversationDelegation | undefined): { total: number; label: string; description: string } {
  const tasks = delegationTaskRows(delegation);
  const running = tasks.filter(({ status }) => status === "running").length;
  const ready = tasks.filter(isDeliverable).length;
  const total = Math.max(tasks.length, delegation?.asParent?.totalTasks ?? 0);
  const label = ready > 0 ? `${ready} to send` : running > 0 ? `${running} working` : String(total);
  const description = [running && `${running} ${running === 1 ? "task" : "tasks"} working`,
    ready && `${ready} ${ready === 1 ? "result" : "results"} ready to send`].filter(Boolean).join(" · ");
  return { total, label, description };
}

export function childStatusLabel(asChild: NonNullable<ConversationDelegation["asChild"]>): string {
  if (asChild.status === "running") {
    return taskChip({ status: "running", workState: asChild.workState, delivery: { state: null, generation: null } }).label;
  }
  return taskOutcomeLabel(asChild.status);
}

const OBSERVED_STATUS: Record<string, string> = {
  queued: "Queued", spawned: "Starting", running: "Running", waiting: "Waiting", completed: "Completed",
  failed: "Failed", cancelled: "Cancelled", interrupted: "Interrupted", unknown: "Unknown", lost: "Lost",
};

export function observedStatusLabel(status: ObservedChildThread["status"]): string {
  return OBSERVED_STATUS[status] ?? status;
}

export function observedName(child: Pick<ObservedChildThread, "name" | "role" | "description">): string {
  return child.name ?? child.role ?? child.description?.split("\n")[0]?.slice(0, 80) ?? "Agent";
}

export function observedLineage(child: ObservedChildThread, children: readonly ObservedChildThread[]): ObservedChildThread[] {
  const byId = new Map(children.map((entry) => [entry.id, entry]));
  const chain: ObservedChildThread[] = [child];
  let parentId = child.parent.parentTraceId;
  while (parentId && chain.length < 8) {
    const parent = byId.get(parentId);
    if (!parent || chain.includes(parent)) break;
    chain.unshift(parent);
    parentId = parent.parent.parentTraceId;
  }
  return chain;
}

export function usageLabel(usage: ObservedChildUsage | null, toolUseCount: number | null): string | null {
  const parts: string[] = [];
  const total = usage?.totalTokens ?? (usage && usage.inputTokens !== null && usage.outputTokens !== null
    ? usage.inputTokens + usage.outputTokens : null);
  if (total !== null) parts.push(`${total.toLocaleString("en-US")} tokens`);
  if (toolUseCount !== null) parts.push(`${toolUseCount} ${toolUseCount === 1 ? "tool use" : "tool uses"}`);
  return parts.length ? parts.join(" · ") : null;
}

export function failureText(failure: unknown, fallback: string): string {
  return failure instanceof Error && failure.message ? failure.message : fallback;
}
