import { useEffect, useRef } from "react";

import type { AppSnapshot, Conversation, ConversationLatestTurnSummary, ConversationShell } from "@shared/contracts";
import { nearestListedConversationId } from "@shared/conversation-ancestry";
import { isListedConversation } from "@shared/conversation-listing";
import type { DesktopNotificationKind } from "@shared/desktop";
import type { WatcherLinkView } from "@shared/watcher";

export function threadNotificationKind(
  previous: Conversation,
  current: Conversation & { latestTurn?: Pick<ConversationLatestTurnSummary, "usageLimited"> | null },
): DesktopNotificationKind | null {
  if (current.status === "needs-input" && previous.status !== "needs-input") {
    return current.attentionKind === "approval" ? "approval" : "input";
  }
  if (current.status === "failed" && previous.status !== "failed") {
    return current.latestTurn?.usageLimited ? "usage-limited" : "failed";
  }
  if (
    current.status === "completed"
    && (
      previous.status !== "completed"
      || previous.completedAt !== current.completedAt
    )
  ) return "completed";
  return null;
}

export function checkingWatcherIds(
  ...snapshots: ReadonlyArray<readonly WatcherLinkView[] | undefined>
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const links of snapshots) {
    for (const link of links ?? []) {
      if (link.status === "waking") ids.add(link.watcherConversationId);
    }
  }
  return ids;
}

export function threadNotificationKindFor(
  previous: Conversation,
  current: Parameters<typeof threadNotificationKind>[1],
  quietConversationIds: ReadonlySet<string>,
): DesktopNotificationKind | null {
  if (quietConversationIds.has(current.id)) return null;
  return threadNotificationKind(previous, current);
}

export function useThreadNotifications(
  snapshot: AppSnapshot | null,
  documentActive: boolean,
  activeConversationVisible: boolean,
  splitConversationIds: ReadonlySet<string>,
  enabled: boolean,
  onActivate: (conversation: Conversation) => void,
  onlyInBackground = false,
): void {
  const previousRef = useRef<Map<string, ConversationShell> | null>(null);
  const previousWatchersRef = useRef<AppSnapshot["watchers"]>(undefined);
  const snapshotRef = useRef(snapshot);
  const activateRef = useRef(onActivate);
  const pendingActivationIdRef = useRef<string | null>(null);
  const rolledChildByRootRef = useRef(new Map<string, string>());
  snapshotRef.current = snapshot;
  activateRef.current = onActivate;

  const resolveActivationTarget = (
    current: AppSnapshot,
    conversationId: string,
  ): ConversationShell | undefined => {
    const rolledChildId = rolledChildByRootRef.current.get(conversationId);
    if (rolledChildId) {
      rolledChildByRootRef.current.delete(conversationId);
      const child = current.conversations.find(({ id }) => id === rolledChildId);
      if (child) return child;
    }
    return current.conversations.find(({ id }) => id === conversationId);
  };

  useEffect(() => {
    const subscribe = window.inertia?.onThreadNotificationActivated;
    if (!subscribe) return;
    return subscribe((conversationId) => {
      const current = snapshotRef.current;
      const conversation = current ? resolveActivationTarget(current, conversationId) : undefined;
      if (!conversation) {
        pendingActivationIdRef.current = conversationId;
        return;
      }
      pendingActivationIdRef.current = null;
      activateRef.current(conversation);
    });
  }, []);

  useEffect(() => {
    const conversationId = pendingActivationIdRef.current;
    if (!conversationId || !snapshot) return;
    const conversation = resolveActivationTarget(snapshot, conversationId);
    if (!conversation) return;
    pendingActivationIdRef.current = null;
    activateRef.current(conversation);
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot) return;
    const next = new Map(snapshot.conversations.map((conversation) => [
      conversation.id,
      conversation,
    ]));
    const previous = previousRef.current;
    const previousWatchers = previousWatchersRef.current;
    previousRef.current = next;
    previousWatchersRef.current = snapshot.watchers;
    if (!previous || !enabled) return;

    const quiet = checkingWatcherIds(previousWatchers, snapshot.watchers);
    const notifiedTargets = new Set<string>();
    for (const conversation of snapshot.conversations) {
      const prior = previous.get(conversation.id);
      if (!prior) continue;
      const kind = threadNotificationKindFor(prior, conversation, quiet);
      if (!kind) continue;
      const listed = isListedConversation(conversation);
      if (!listed && kind !== "approval" && kind !== "input") continue;
      const targetId = listed
        ? conversation.id
        : nearestListedConversationId(conversation.id, next);
      if (!targetId || notifiedTargets.has(targetId)) continue;
      const target = next.get(targetId);
      if (!target) continue;
      if (
        (target.snoozedUntil && Date.parse(target.snoozedUntil) > Date.now())
        || (conversation.snoozedUntil && Date.parse(conversation.snoozedUntil) > Date.now())
      ) continue;
      if (
        documentActive
        && activeConversationVisible
        && (
          snapshot.activeConversationId === target.id
          || splitConversationIds.has(target.id)
          || snapshot.activeConversationId === conversation.id
          || splitConversationIds.has(conversation.id)
        )
      ) continue;
      notifiedTargets.add(target.id);
      if (!listed) rolledChildByRootRef.current.set(target.id, conversation.id);
      else rolledChildByRootRef.current.delete(target.id);
      const notification = window.inertia?.showThreadNotification?.({
        conversationId: target.id,
        kind,
        ...(onlyInBackground ? { onlyInBackground } : {}),
      });
      void notification?.catch(() => undefined);
    }
  }, [
    activeConversationVisible,
    documentActive,
    enabled,
    onlyInBackground,
    snapshot,
    splitConversationIds,
  ]);
}

export function ThreadNotifications(props: {
  snapshot: AppSnapshot | null;
  documentActive: boolean;
  activeConversationVisible: boolean;
  splitConversationIds: ReadonlySet<string>;
  enabled: boolean;
  onlyInBackground?: boolean;
  onActivate: (conversation: Conversation) => void;
}): null {
  useThreadNotifications(
    props.snapshot,
    props.documentActive,
    props.activeConversationVisible,
    props.splitConversationIds,
    props.enabled,
    props.onActivate,
    props.onlyInBackground,
  );
  return null;
}
