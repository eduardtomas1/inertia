import type { Conversation, WorkspaceRun } from "@shared/contracts";
import { canOrganizeThread } from "@shared/thread-organization";

import { EN_COLLATOR } from "./fastCompare";
import { sidebarThreadView } from "./sidebarModel";
import { workArea } from "./sidebarSections";

export interface ConversationGroupPlan {
  members: readonly Conversation[];
  pin: { pinned: boolean; targets: readonly Conversation[] };
  settle: readonly Conversation[];
  reopen: readonly Conversation[];
  snooze: readonly Conversation[];
  unsnooze: readonly Conversation[];
  open: boolean;
}

function snoozedAt(conversation: Pick<Conversation, "snoozedUntil">, now: number): boolean {
  return Boolean(conversation.snoozedUntil) && Date.parse(conversation.snoozedUntil!) > now;
}

export function conversationGroupMembers(
  conversations: readonly Conversation[],
  groupId: string,
): Conversation[] {
  return conversations
    .filter(({ archivedAt, group }) => archivedAt === null && group?.id === groupId)
    .sort((left, right) => (
      left.group!.order - right.group!.order
      || EN_COLLATOR.compare(left.createdAt, right.createdAt)
      || EN_COLLATOR.compare(left.id, right.id)
    ));
}

export function conversationGroupPlan(
  members: readonly Conversation[],
  runs: readonly WorkspaceRun[],
  now: number,
): ConversationGroupPlan {
  const open = members.filter(({ settledAt }) => settledAt === null);
  const organizable = open.filter((conversation) => canOrganizeThread(conversation, runs));
  const allPinned = members.length > 0 && members.every(({ pinnedAt }) => Boolean(pinnedAt));
  return {
    members,
    pin: { pinned: !allPinned, targets: members.filter(({ pinnedAt }) => Boolean(pinnedAt) === allPinned) },
    settle: organizable,
    reopen: members.filter(({ settledAt }) => settledAt !== null),
    snooze: organizable,
    unsnooze: open.filter((conversation) => snoozedAt(conversation, now)),
    open: open.length > 0,
  };
}

export function conversationsListedWith(
  conversation: Conversation,
  conversations: readonly Conversation[],
  runs: readonly WorkspaceRun[],
  now: number,
): readonly Conversation[] {
  if (!conversation.group) return [];
  const area = (member: Conversation): ReturnType<typeof workArea> => workArea(sidebarThreadView(member, null, runs), now);
  return conversationGroupMembers(conversations, conversation.group.id)
    .filter((member) => area(member) === area(conversation));
}
