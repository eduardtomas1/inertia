import type { ArchivedDelegatedChild, ConversationShell } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary, DelegatedWorkState } from "@shared/orchestration-delegation";
import { fastModeProviderValue } from "@shared/model-routing";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import type { DelegatedAgentRow, DelegatedAgentStatus } from "./delegated-agents-contract";
import { delegationTaskRows } from "./delegation-task-rows";

export const DELEGATED_AGENTS_INITIAL_COUNT = 6;
export const DELEGATED_AGENTS_PAGE_COUNT = 12;

export type DelegatedAgentShell = Pick<ConversationShell,
  "id" | "title" | "providerId" | "model" | "modelSelection" | "createdAt" | "latestTurn"
  | "pendingApproval" | "pendingInput" | "delegatedFrom"> & Partial<Pick<ConversationShell, "status" | "branch" | "worktreePath" | "pendingUserInput">>;

export type DelegatedAgentWaitingFor = "approval" | "input" | "agent";

const THREAD_STATUS: Record<NonNullable<DelegatedAgentShell["status"]>, DelegatedAgentStatus> = {
  idle: "idle", running: "running", "needs-input": "waiting", completed: "completed", failed: "failed",
};

export interface NativeAgentRowInfo {
  ownerConversationId: string;
  traceId: string;
  canStop: boolean;
  preview: string | null;
}

export interface DelegatedAgentEntry extends DelegatedAgentRow {
  native?: NativeAgentRowInfo;
  taskId?: string | null;
  workState?: DelegatedWorkState | null;
  archived: boolean;
  waitingFor: DelegatedAgentWaitingFor | null;
  turnId: string | null;
  reasoningEffort: string | null;
  fast: boolean;
  branch: string | null;
  worktreePath: string | null;
}

export interface DelegatedAgentGroups {
  parent: { conversationId: string; title: string } | null;
  active: DelegatedAgentEntry[];
  previous: DelegatedAgentEntry[];
}

const STATUS_LABELS: Record<DelegatedAgentStatus, string> = {
  running: "Running",
  waiting: "Waiting",
  completed: "Done",
  failed: "Failed",
  stopped: "Stopped",
  idle: "Idle",
};

export function delegatedAgentStatusLabel(status: DelegatedAgentStatus): string {
  return STATUS_LABELS[status];
}

export function isActiveDelegatedAgent(status: DelegatedAgentStatus): boolean {
  return status === "running" || status === "waiting";
}

export function delegatedAgentWaitingFor(
  shell: Pick<DelegatedAgentShell, "latestTurn" | "pendingApproval" | "pendingInput" | "pendingUserInput">,
): DelegatedAgentWaitingFor | null {
  const turn = shell.latestTurn;
  if (turn && isAgentTurnTerminalStatus(turn.status)) return null;
  if (shell.pendingApproval || turn?.status === "waiting-for-approval") return "approval";
  if (shell.pendingUserInput) return "input";
  if (shell.pendingInput || turn?.status === "waiting-for-input") return "agent";
  return null;
}

export function delegatedAgentStatus(
  shell: Pick<DelegatedAgentShell, "latestTurn" | "pendingApproval" | "pendingInput" | "status">,
  task?: Pick<DelegatedTaskSummary, "status" | "workState" | "needsAction"> | null,
): DelegatedAgentStatus {
  if (task && task.status === "running" && (task.workState === "working" || task.workState === "waiting_for_children")) {
    if (task.needsAction || shell.pendingApproval || shell.pendingInput) return "waiting";
    return "running";
  }
  const turn = shell.latestTurn;
  if (!turn) return shell.pendingApproval || shell.pendingInput ? "waiting" : THREAD_STATUS[shell.status ?? "idle"] ?? "idle";
  if (isAgentTurnTerminalStatus(turn.status)) {
    if (turn.status === "completed") return "completed";
    return turn.status === "failed" ? "failed" : "stopped";
  }
  if (shell.pendingApproval || shell.pendingInput) return "waiting";
  return turn.status === "waiting-for-approval" || turn.status === "waiting-for-input" ? "waiting" : "running";
}

function modelLabel(shell: DelegatedAgentShell): string | null {
  const selection = shell.latestTurn?.modelSelection ?? shell.modelSelection;
  const alias = selection?.alias?.trim();
  if (alias) return alias;
  const model = shell.latestTurn?.model || selection?.modelId || shell.model;
  return model && model !== "provider-default" ? model : null;
}

function reasoningEffort(shell: DelegatedAgentShell): string | null {
  const effort = shell.latestTurn?.reasoningEffort || shell.latestTurn?.modelSelection?.reasoningEffort || shell.modelSelection?.reasoningEffort;
  return effort?.trim() || null;
}

function fastMode(shell: DelegatedAgentShell): boolean {
  const selection = shell.latestTurn?.modelSelection ?? shell.modelSelection;
  return Boolean(selection && fastModeProviderValue(selection));
}

export function delegatedAgentRow(
  shell: DelegatedAgentShell,
  task?: Pick<DelegatedTaskSummary, "taskId" | "status" | "workState" | "needsAction"> | null,
): DelegatedAgentEntry {
  const turn = shell.latestTurn;
  const status = delegatedAgentStatus(shell, task);
  return {
    childConversationId: shell.id,
    ...(task ? { taskId: task.taskId, workState: task.workState } : {}),
    archived: false,
    waitingFor: delegatedAgentWaitingFor(shell),
    turnId: turn?.id ?? null,
    reasoningEffort: reasoningEffort(shell),
    fast: fastMode(shell),
    branch: shell.branch ?? null,
    worktreePath: shell.worktreePath ?? null,
    title: shell.title,
    providerId: turn?.providerId ?? shell.providerId,
    modelLabel: modelLabel(shell),
    status,
    createdAt: shell.createdAt,
    startedAt: turn?.startedAt ?? null,
    completedAt: !isActiveDelegatedAgent(status) && turn && isAgentTurnTerminalStatus(turn.status) ? turn.completedAt : null,
  };
}

export function compareDelegatedAgents(left: Pick<DelegatedAgentRow, "createdAt" | "childConversationId">,
  right: Pick<DelegatedAgentRow, "createdAt" | "childConversationId">): number {
  const leftTime = Date.parse(left.createdAt);
  const rightTime = Date.parse(right.createdAt);
  const leftValid = Number.isFinite(leftTime);
  const rightValid = Number.isFinite(rightTime);
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  if (leftValid && rightValid && leftTime !== rightTime) return rightTime - leftTime;
  return left.childConversationId < right.childConversationId ? -1 : left.childConversationId > right.childConversationId ? 1 : 0;
}

export function archivedDelegatedAgentStatus(turn: ArchivedDelegatedChild["latestTurn"]): DelegatedAgentStatus {
  if (!turn) return "idle";
  if (turn.status === "completed") return "completed";
  return turn.status === "failed" ? "failed" : "stopped";
}

export function archivedDelegatedAgentRow(child: ArchivedDelegatedChild): DelegatedAgentEntry {
  const status = archivedDelegatedAgentStatus(child.latestTurn);
  return {
    childConversationId: child.id,
    archived: true,
    waitingFor: null,
    turnId: null,
    reasoningEffort: null,
    fast: false,
    branch: null,
    worktreePath: null,
    title: child.title,
    providerId: child.providerId,
    modelLabel: child.modelLabel && child.modelLabel !== "provider-default" ? child.modelLabel : null,
    status,
    createdAt: child.createdAt,
    startedAt: child.latestTurn?.startedAt ?? null,
    completedAt: child.latestTurn?.completedAt ?? null,
  };
}

function unresolvedTasksByChild(delegation: ConversationDelegation | undefined): Map<string, DelegatedTaskSummary> {
  const byChild = new Map<string, DelegatedTaskSummary>();
  for (const task of delegation?.asParent?.tasks ?? []) {
    if (task.status !== "running" && task.workState !== "working" && task.workState !== "waiting_for_children") continue;
    if (!byChild.has(task.childConversationId)) byChild.set(task.childConversationId, task);
  }
  return byChild;
}

export function delegatedAgentGroups(
  conversations: readonly DelegatedAgentShell[],
  conversationId: string,
  archivedChildren: readonly ArchivedDelegatedChild[] = [],
  nativeRows: readonly DelegatedAgentEntry[] = [],
  delegation?: ConversationDelegation,
): DelegatedAgentGroups {
  const rows: DelegatedAgentEntry[] = [...nativeRows];
  const unresolvedTasks = unresolvedTasksByChild(delegation);
  const listed = new Set<string>();
  let parentId: string | null = null;
  let parentTitle: string | null = null;
  for (const shell of conversations) {
    if (shell.id === conversationId) parentId = shell.delegatedFrom?.parentConversationId ?? null;
    else if (shell.delegatedFrom?.parentConversationId === conversationId) {
      listed.add(shell.id);
      rows.push(delegatedAgentRow(shell, unresolvedTasks.get(shell.id)));
    }
  }
  for (const child of archivedChildren) {
    if (child.delegatedFrom.parentConversationId !== conversationId || child.id === conversationId || listed.has(child.id)) continue;
    listed.add(child.id);
    rows.push(archivedDelegatedAgentRow(child));
  }
  if (parentId) parentTitle = conversations.find(({ id }) => id === parentId)?.title.trim() || null;
  rows.sort(compareDelegatedAgents);
  return {
    parent: parentId && parentId !== conversationId ? { conversationId: parentId, title: parentTitle ?? "Parent chat" } : null,
    active: rows.filter(({ status }) => isActiveDelegatedAgent(status)),
    previous: rows.filter(({ status }) => !isActiveDelegatedAgent(status)),
  };
}

export function hasDelegatedAgentLineage(groups: DelegatedAgentGroups): boolean {
  return groups.parent !== null || groups.active.length > 0 || groups.previous.length > 0;
}

export function delegatedAgentElapsedMs(row: Pick<DelegatedAgentRow, "status" | "startedAt" | "completedAt">, now: number): number | null {
  if (!row.startedAt) return null;
  const start = Date.parse(row.startedAt);
  const end = isActiveDelegatedAgent(row.status) ? now : row.completedAt ? Date.parse(row.completedAt) : Number.NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

export function formatDelegatedAgentElapsed(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 600) return `${Math.floor(minutes / 6) / 10}h`;
  return `${Math.floor(minutes / 60)}h`;
}

export function formatDelegatedAgentElapsedLong(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export const DELEGATED_AGENT_PREVIEW_LIMIT = 280;

export function plainDelegatedAgentText(text: string): string {
  return text
    .replace(/^[ \t]*(?:```|~~~).*$/gmu, "")
    .replace(/!?\[([^\]]+)\]\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/gu, "$1")
    .replace(/`+/gu, "")
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gmu, "")
    .replace(/^[ \t]*>[ \t]?/gmu, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gmu, "")
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/gu, "$2")
    .replace(/(^|[^\w*])([*_])(?=\S)([^*_\n]*?\S)\2(?![\w*])/gu, "$1$3")
    .replace(/\s+/gu, " ")
    .trim();
}

export function delegatedAgentPreview(text: string | null | undefined): string | null {
  const plain = text ? plainDelegatedAgentText(text) : "";
  if (!plain) return null;
  const characters = Array.from(plain);
  if (characters.length <= DELEGATED_AGENT_PREVIEW_LIMIT) return plain;
  return `${characters.slice(0, DELEGATED_AGENT_PREVIEW_LIMIT - 1).join("").trimEnd()}…`;
}

export function delegatedAgentModelLine(row: Pick<DelegatedAgentEntry, "modelLabel" | "reasoningEffort" | "fast">,
  providerName: string): string {
  return [row.modelLabel ?? providerName, row.reasoningEffort, row.fast ? "Fast" : null].filter(Boolean).join(" · ");
}

export function delegatedAgentWorkspace(row: Pick<DelegatedAgentEntry, "branch" | "worktreePath">): { kind: "branch" | "folder"; value: string } | null {
  if (row.branch) return { kind: "branch", value: row.branch };
  const folder = row.worktreePath?.split(/[\\/]/u).filter(Boolean).at(-1);
  return folder ? { kind: "folder", value: folder } : null;
}

export function delegatedTasksByChild(delegation: ConversationDelegation | undefined): Map<string, DelegatedTaskSummary> {
  const byChild = new Map<string, DelegatedTaskSummary>();
  for (const task of delegationTaskRows(delegation)) {
    if (!byChild.has(task.childConversationId)) byChild.set(task.childConversationId, task);
  }
  return byChild;
}

export function nextDelegatedAgentsVisibleCount(visible: number, total: number): number {
  return Math.min(total, visible + DELEGATED_AGENTS_PAGE_COUNT);
}
