import type { ConversationShell } from "@shared/contracts";
import { isAgentTurnTerminalStatus } from "@shared/turn-lifecycle";
import type { DelegatedAgentRow, DelegatedAgentStatus } from "./delegated-agents-contract";

export const DELEGATED_AGENTS_INITIAL_COUNT = 6;
export const DELEGATED_AGENTS_PAGE_COUNT = 12;

export type DelegatedAgentShell = Pick<ConversationShell,
  "id" | "title" | "providerId" | "model" | "modelSelection" | "createdAt" | "latestTurn"
  | "pendingApproval" | "pendingInput" | "delegatedFrom">;

export interface DelegatedAgentGroups {
  parent: { conversationId: string; title: string } | null;
  active: DelegatedAgentRow[];
  previous: DelegatedAgentRow[];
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

export function delegatedAgentStatus(shell: Pick<DelegatedAgentShell, "latestTurn" | "pendingApproval" | "pendingInput">): DelegatedAgentStatus {
  const turn = shell.latestTurn;
  if (!turn) return shell.pendingApproval || shell.pendingInput ? "waiting" : "idle";
  if (isAgentTurnTerminalStatus(turn.status)) {
    if (turn.status === "completed") return "completed";
    return turn.status === "failed" ? "failed" : "stopped";
  }
  if (shell.pendingApproval || shell.pendingInput) return "waiting";
  return turn.status === "waiting-for-approval" || turn.status === "waiting-for-input" ? "waiting" : "running";
}

function modelLabel(shell: DelegatedAgentShell): string | null {
  const model = shell.latestTurn?.model || shell.modelSelection?.modelId || shell.model;
  return model && model !== "provider-default" ? model : null;
}

export function delegatedAgentRow(shell: DelegatedAgentShell): DelegatedAgentRow {
  const turn = shell.latestTurn;
  return {
    childConversationId: shell.id,
    title: shell.title,
    providerId: turn?.providerId ?? shell.providerId,
    modelLabel: modelLabel(shell),
    status: delegatedAgentStatus(shell),
    createdAt: shell.createdAt,
    startedAt: turn?.startedAt ?? null,
    completedAt: turn && isAgentTurnTerminalStatus(turn.status) ? turn.completedAt : null,
  };
}

function newestFirst(left: DelegatedAgentRow, right: DelegatedAgentRow): number {
  const byCreation = Date.parse(right.createdAt) - Date.parse(left.createdAt);
  if (Number.isFinite(byCreation) && byCreation !== 0) return byCreation;
  return left.childConversationId < right.childConversationId ? -1 : left.childConversationId > right.childConversationId ? 1 : 0;
}

export function delegatedAgentGroups(
  conversations: readonly DelegatedAgentShell[],
  conversationId: string,
): DelegatedAgentGroups {
  const rows: DelegatedAgentRow[] = [];
  let parentId: string | null = null;
  let parentTitle: string | null = null;
  for (const shell of conversations) {
    if (shell.id === conversationId) parentId = shell.delegatedFrom?.parentConversationId ?? null;
    else if (shell.delegatedFrom?.parentConversationId === conversationId) rows.push(delegatedAgentRow(shell));
  }
  if (parentId) parentTitle = conversations.find(({ id }) => id === parentId)?.title ?? null;
  rows.sort(newestFirst);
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

export function nextDelegatedAgentsVisibleCount(visible: number, total: number): number {
  return Math.min(total, visible + DELEGATED_AGENTS_PAGE_COUNT);
}
