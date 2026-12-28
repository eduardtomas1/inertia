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
  pendingApproval?: boolean;
  pendingInput?: boolean;
};

export interface SidebarThreadView {
  conversation: Conversation;
  run: WorkspaceRun | null;
  status: SidebarThreadStatus;
  pullRequestAlert?: boolean;
  needsAttention: boolean;
  unread: boolean;
  hidden: boolean;
  settled: boolean;
}

export type SidebarWorkSectionId = "needs-you" | "idle" | "working" | "snoozed" | "done";

export type WorkSignal = "approval" | "input" | "pull-request" | "failed" | "limited" | "working" | "waiting" | "unread";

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
  const pullRequestAlert = Boolean(conversation.pullRequestFollow?.alertId);
  const requestPending = pullRequestAlert && (conversation.pendingApproval || conversation.pendingInput || conversation.status === "needs-input");
  const reported: SidebarThreadStatus = run?.status === "waiting" || requestPending
    ? conversation.attentionKind === "approval" || conversation.pendingApproval ? "approval" : "input"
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
    ...(pullRequestAlert ? { pullRequestAlert } : {}),
    needsAttention: pullRequestAlert || (runAttention?.needsAttention
      ?? (status === "approval" || status === "input" || status === "failed" || status === "limited")),
    unread: Boolean(conversation.markedUnreadAt) || (runAttention?.unread ?? hasUnreadCompletion(conversation, activeConversationId)),
    hidden: !pullRequestAlert && runAttention?.bucket === "hidden",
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

export const SIGNAL_URGENCY: readonly WorkSignal[] = [
  "approval", "input", "pull-request", "failed", "limited", "unread", "working", "waiting",
];

type SignalView = Pick<SidebarThreadView, "needsAttention" | "status" | "unread" | "pullRequestAlert">;

export function workSignal({ needsAttention, status, unread, pullRequestAlert }: SignalView): WorkSignal | null {
  if (status === "approval" || status === "input") return status;
  if (pullRequestAlert) return "pull-request";
  if (status === "working" || status === "waiting") return status;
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

export function pullRequestAlertText({ pullRequestFollow: follow, settledAt }: Conversation): string | null {
  return follow?.alertReason ? `${settledAt ? "Settled · " : ""}PR #${follow.number} · ${follow.alertReason}` : null;
}

export function needsYou(view: SignalView): boolean {
  const signal = workSignal(view);
  return signal !== null && !isWorkingSignal(signal);
}

export function mostUrgentSignal(views: Iterable<SignalView>): WorkSignal | null {
  const shown = new Set<WorkSignal | null>();
  for (const view of views) shown.add(workSignal(view));
  return SIGNAL_URGENCY.find((signal) => shown.has(signal)) ?? null;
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
