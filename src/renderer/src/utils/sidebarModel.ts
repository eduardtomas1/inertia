import type { Conversation, ConversationLatestTurnSummary, WorkspaceRun } from "@shared/contracts";
import {
  indexConversationWorkspaceRuns,
  selectConversationWorkspaceRun,
  workspaceRunAttentionView,
} from "../../../shared/attention";
import { statusKindIsAmbient, type StatusKind } from "../components/status-surface/statusSurfaceModel";
import { EN_COLLATOR, compareIsoTextDesc as compareTextDesc } from "./fastCompare";

export type SidebarThreadStatus = "working" | "waiting" | "approval" | "input" | "failed" | "limited" | "completed" | "idle";
type SidebarConversation = Conversation & {
  latestTurn?: Pick<ConversationLatestTurnSummary, "status" | "usageLimited"> | null;
};

export interface SidebarThreadView {
  conversation: Conversation;
  run: WorkspaceRun | null;
  status: SidebarThreadStatus;
  needsAttention: boolean;
  unread: boolean;
  hidden: boolean;
  settled: boolean;
}

export type SidebarWorkSectionId = "needs-you" | "idle" | "working" | "snoozed" | "done";

export type WorkSignal = "approval" | "input" | "failed" | "limited" | "working" | "waiting" | "unread";

export function hasUnreadCompletion(conversation: Conversation, activeConversationId: string | null): boolean {
  if (!conversation.completedAt || conversation.id === activeConversationId) return false;
  if (!conversation.lastViewedAt) return true;
  return conversation.completedAt > conversation.lastViewedAt;
}

function sidebarThreadViewForRun(
  conversation: SidebarConversation,
  activeConversationId: string | null,
  run: WorkspaceRun | null,
): SidebarThreadView {
  const runAttention = run ? workspaceRunAttentionView(run) : null;
  const reported: SidebarThreadStatus = run?.status === "waiting"
    ? conversation.attentionKind === "approval" ? "approval" : "input"
    : run?.status === "running"
      ? "working"
      : run?.status === "failed"
        ? "failed"
        : run?.status === "succeeded"
          ? "completed"
          : run
            ? "idle"
            : conversation.status === "needs-input"
              ? conversation.attentionKind === "approval" ? "approval" : "input"
              : conversation.status === "running"
                ? "working"
                : conversation.status === "failed"
                  ? "failed"
                  : conversation.status === "completed"
                    ? "completed"
                    : "idle";
  const status: SidebarThreadStatus = reported === "failed"
    && conversation.latestTurn?.status === "failed"
    && conversation.latestTurn.usageLimited === true
    ? "limited"
    : reported;
  return {
    conversation,
    run,
    status,
    needsAttention: runAttention?.needsAttention
      ?? (status === "approval" || status === "input" || status === "failed" || status === "limited"),
    unread: Boolean(conversation.markedUnreadAt) || (runAttention?.unread ?? hasUnreadCompletion(conversation, activeConversationId)),
    hidden: runAttention?.bucket === "hidden",
    settled: conversation.settledAt !== null,
  };
}

export function sidebarThreadView(
  conversation: SidebarConversation,
  activeConversationId: string | null,
  runs: readonly WorkspaceRun[] = [],
): SidebarThreadView {
  return sidebarThreadViewForRun(
    conversation,
    activeConversationId,
    selectConversationWorkspaceRun(conversation.id, runs),
  );
}

const previousViews = new WeakMap<
  readonly SidebarConversation[],
  readonly [activeConversationId: string | null, views: ReadonlyMap<string, SidebarThreadView>]
>();

const cachedConversationViews = new WeakMap<
  SidebarConversation,
  { active: boolean; run: WorkspaceRun | null; view: SidebarThreadView }
>();

export function sidebarThreadViewMap(
  conversations: readonly SidebarConversation[],
  activeConversationId: string | null,
  runs: readonly WorkspaceRun[] = [],
): ReadonlyMap<string, SidebarThreadView> {
  const runsByConversation = indexConversationWorkspaceRuns(runs);
  const [previousActiveConversationId, previous] = previousViews.get(conversations) ?? [];
  const prior = previousActiveConversationId === activeConversationId ? previous : undefined;
  let reused = prior !== undefined && prior.size === conversations.length;
  const views = new Map<string, SidebarThreadView>();
  for (const conversation of conversations) {
    const run = runsByConversation.get(conversation.id) ?? null;
    const priorView = prior?.get(conversation.id);
    if (priorView && priorView.conversation === conversation && priorView.run === run) {
      views.set(conversation.id, priorView);
      continue;
    }
    reused = false;
    const active = conversation.id === activeConversationId;
    const cached = cachedConversationViews.get(conversation);
    if (cached && cached.active === active && cached.run === run) {
      views.set(conversation.id, cached.view);
      continue;
    }
    const view = sidebarThreadViewForRun(conversation, activeConversationId, run);
    cachedConversationViews.set(conversation, { active, run, view });
    views.set(conversation.id, view);
  }
  const result = reused ? prior! : views;
  previousViews.set(conversations, [activeConversationId, result]);
  return result;
}

const statusPriority: Record<SidebarThreadStatus, number> = {
  approval: 0,
  input: 1,
  working: 2,
  waiting: 2,
  failed: 3,
  limited: 3,
  completed: 4,
  idle: 4,
};

const SIGNAL_URGENCY: Record<WorkSignal, number> = {
  approval: 0,
  input: 1,
  failed: 2,
  limited: 3,
  working: 4,
  waiting: 5,
  unread: 6,
};

export function workSignal(
  { needsAttention, status, unread }: Pick<SidebarThreadView, "needsAttention" | "status" | "unread">,
): WorkSignal | null {
  if (status === "approval" || status === "input" || status === "working" || status === "waiting") return status;
  if (needsAttention && (status === "failed" || status === "limited")) return status;
  return unread ? "unread" : null;
}

const SIGNAL_STATUS_KIND: Partial<Record<WorkSignal, StatusKind>> = {
  approval: "approval",
  input: "question",
  limited: "limit",
  working: "working",
  waiting: "working",
};

export function isWorkingSignal(signal: WorkSignal | null): boolean {
  const kind = signal === null ? undefined : SIGNAL_STATUS_KIND[signal];
  return kind !== undefined && statusKindIsAmbient(kind);
}

export function asksYou({ status }: Pick<SidebarThreadView, "status">): boolean {
  return status === "approval" || status === "input";
}

export function needsYou(view: Pick<SidebarThreadView, "needsAttention" | "status" | "unread">): boolean {
  const signal = workSignal(view);
  return signal !== null && !isWorkingSignal(signal);
}

export function mostUrgentSignal(
  views: Iterable<Pick<SidebarThreadView, "needsAttention" | "status" | "unread">>,
): WorkSignal | null {
  let urgent: WorkSignal | null = null;
  for (const view of views) {
    const signal = workSignal(view);
    if (signal !== null && (urgent === null || SIGNAL_URGENCY[signal] < SIGNAL_URGENCY[urgent])) urgent = signal;
  }
  return urgent;
}

export function sortActivityThreads(
  conversations: readonly SidebarConversation[],
  activeConversationId: string | null,
  runs: readonly WorkspaceRun[] = [],
): SidebarThreadView[] {
  const views = sidebarThreadViewMap(
    conversations,
    activeConversationId,
    runs,
  );
  return sortSidebarThreadViews(conversations
    .filter(({ archivedAt }) => archivedAt === null)
    .map((conversation) => views.get(conversation.id)!));
}

export function sortSidebarThreadViews(
  threads: readonly SidebarThreadView[],
): SidebarThreadView[] {
  return threads
    .filter(({ conversation }) => conversation.archivedAt === null)
    .sort((a, b) => (
      Number(a.settled) - Number(b.settled)
      || Number(b.needsAttention) - Number(a.needsAttention)
      || Number(Boolean(b.conversation.pinnedAt))
        - Number(Boolean(a.conversation.pinnedAt))
      || statusPriority[a.status] - statusPriority[b.status]
      || Number(b.unread) - Number(a.unread)
      || (
        a.status === "working" && b.status === "working"
          ? compareTextDesc(
              a.run?.startedAt ?? a.conversation.createdAt,
              b.run?.startedAt ?? b.conversation.createdAt,
            )
          : compareTextDesc(a.conversation.updatedAt, b.conversation.updatedAt)
      )
      || EN_COLLATOR.compare(a.conversation.id, b.conversation.id)
    ));
}

export type SidebarNavigationKey = "ArrowDown" | "ArrowUp" | "Home" | "End";

export function isSidebarNavigationKey(key: string): key is SidebarNavigationKey {
  return key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End";
}

export function nextSidebarNavigationIndex(
  currentIndex: number,
  key: SidebarNavigationKey,
  itemCount: number,
): number {
  if (itemCount <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return itemCount - 1;
  if (currentIndex < 0 || currentIndex >= itemCount) {
    return key === "ArrowUp" ? itemCount - 1 : 0;
  }
  if (key === "ArrowDown") return (currentIndex + 1) % itemCount;
  return (currentIndex - 1 + itemCount) % itemCount;
}

export function nextSelectableNavigationIndex(
  indices: readonly number[],
  currentIndex: number,
  key: SidebarNavigationKey,
): number {
  return indices[nextSidebarNavigationIndex(
    indices.indexOf(currentIndex),
    key,
    indices.length,
  )] ?? -1;
}
