import type { ConversationShell } from "@shared/contracts";
import type { ConversationDelegation, DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { fastModeProviderValue } from "@shared/model-routing";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import type { DelegatedAgentRow, DelegatedAgentStatus } from "./delegated-agents-contract";
import { delegationTaskRows } from "./delegation-model";

export const DELEGATED_AGENTS_INITIAL_COUNT = 6;
export const DELEGATED_AGENTS_PAGE_COUNT = 12;

export type DelegatedAgentShell = Pick<ConversationShell,
  "id" | "title" | "providerId" | "model" | "modelSelection" | "createdAt" | "latestTurn"
  | "pendingApproval" | "pendingInput" | "delegatedFrom"> & Partial<Pick<ConversationShell, "status" | "branch" | "worktreePath">>;

const THREAD_STATUS: Record<NonNullable<DelegatedAgentShell["status"]>, DelegatedAgentStatus> = {
  idle: "idle", running: "running", "needs-input": "waiting", completed: "completed", failed: "failed",
};

export interface DelegatedAgentEntry extends DelegatedAgentRow {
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

export function delegatedAgentStatus(shell: Pick<DelegatedAgentShell, "latestTurn" | "pendingApproval" | "pendingInput" | "status">): DelegatedAgentStatus {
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

export function delegatedAgentRow(shell: DelegatedAgentShell): DelegatedAgentEntry {
  const turn = shell.latestTurn;
  return {
    childConversationId: shell.id,
    turnId: turn?.id ?? null,
    reasoningEffort: reasoningEffort(shell),
    fast: fastMode(shell),
    branch: shell.branch ?? null,
    worktreePath: shell.worktreePath ?? null,
    title: shell.title,
    providerId: turn?.providerId ?? shell.providerId,
    modelLabel: modelLabel(shell),
    status: delegatedAgentStatus(shell),
    createdAt: shell.createdAt,
    startedAt: turn?.startedAt ?? null,
    completedAt: turn && isAgentTurnTerminalStatus(turn.status) ? turn.completedAt : null,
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

export function delegatedAgentGroups(
  conversations: readonly DelegatedAgentShell[],
  conversationId: string,
): DelegatedAgentGroups {
  const rows: DelegatedAgentEntry[] = [];
  let parentId: string | null = null;
  let parentTitle: string | null = null;
  for (const shell of conversations) {
    if (shell.id === conversationId) parentId = shell.delegatedFrom?.parentConversationId ?? null;
    else if (shell.delegatedFrom?.parentConversationId === conversationId) rows.push(delegatedAgentRow(shell));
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

export function delegatedAgentPreview(text: string | null | undefined): string | null {
  const compact = text?.trim().replace(/\s+/gu, " ") ?? "";
  if (!compact) return null;
  return compact.length <= DELEGATED_AGENT_PREVIEW_LIMIT ? compact : `${compact.slice(0, DELEGATED_AGENT_PREVIEW_LIMIT - 1)}…`;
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
