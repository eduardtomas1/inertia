import type { Conversation, WorkspaceRun } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";
import { canOrganizeThread } from "@shared/thread-organization";

import { EN_COLLATOR } from "./fastCompare";
import { listedGroups } from "./sidebarGroups";

type MemberState = Pick<Conversation, "id" | "archivedAt" | "settledAt" | "snoozedUntil" | "pinnedAt" | "group">;

export interface ConversationGroupPlan {
  members: readonly Conversation[];
  pin: { pinned: boolean; targets: readonly Conversation[] };
  settle: readonly Conversation[];
  reopen: readonly Conversation[];
  snooze: readonly Conversation[];
  unsnooze: readonly Conversation[];
  open: boolean;
}

export interface ConversationGroupChoice extends ConversationGroup {
  snoozed: boolean;
}

export type ConversationGroupChange =
  | { kind: "settle" | "reopen" | "ungroup"; group: ConversationGroup; members: readonly Conversation[] }
  | { kind: "snooze"; group: ConversationGroup; members: readonly Conversation[]; until: string }
  | { kind: "pin"; group: ConversationGroup; members: readonly Conversation[]; pinned: boolean }
  | { kind: "join"; conversation: Conversation; groupId: string; until: string };

function snoozedAt(conversation: Pick<Conversation, "snoozedUntil">, now: number): boolean {
  return Boolean(conversation.snoozedUntil) && Date.parse(conversation.snoozedUntil!) > now;
}

function sameInstant(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return !left && !right;
  return Date.parse(left) === Date.parse(right);
}

export function conversationGroupMembers(
  conversations: readonly Conversation[],
  groupId: string,
): Conversation[] {
  return conversations
    .filter(({ group }) => group?.id === groupId)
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
  const listed = members.filter(({ archivedAt }) => archivedAt === null);
  const open = listed.filter(({ settledAt }) => settledAt === null);
  const organizable = open.filter((conversation) => canOrganizeThread(conversation, runs));
  const allPinned = listed.length > 0 && listed.every(({ pinnedAt }) => Boolean(pinnedAt));
  return {
    members,
    pin: { pinned: !allPinned, targets: listed.filter(({ pinnedAt }) => Boolean(pinnedAt) === allPinned) },
    settle: organizable,
    reopen: listed.filter(({ settledAt }) => settledAt !== null),
    snooze: organizable,
    unsnooze: open.filter((conversation) => snoozedAt(conversation, now)),
    open: open.length > 0,
  };
}

export function conversationGroupChoices(
  conversations: readonly Conversation[],
  conversation: Conversation,
  now: number,
): ConversationGroupChoice[] {
  return listedGroups(conversations)
    .filter(({ id, open }) => open && id !== conversation.group?.id)
    .map(({ id, name }) => ({
      id,
      name,
      snoozed: conversations
        .filter((member) => member.group?.id === id && member.archivedAt === null && member.settledAt === null)
        .every((member) => snoozedAt(member, now)),
    }));
}

function listingBucket(conversation: Conversation, now: number): "archived" | "settled" | "snoozed" | "open" {
  if (conversation.archivedAt !== null) return "archived";
  if (conversation.settledAt !== null) return "settled";
  return snoozedAt(conversation, now) ? "snoozed" : "open";
}

export function conversationGroupMove(
  conversations: readonly Conversation[],
  conversation: Conversation,
  step: -1 | 1,
  now: number,
): { beforeConversationId: string | null } | null {
  const group = conversation.group;
  if (!group) return null;
  const members = conversationGroupMembers(conversations, group.id);
  const bucket = listingBucket(conversation, now);
  const siblings = members.filter((member) => listingBucket(member, now) === bucket);
  const neighbour = siblings[siblings.findIndex(({ id }) => id === conversation.id) + step];
  if (!siblings.some(({ id }) => id === conversation.id) || !neighbour) return null;
  if (step < 0) return { beforeConversationId: neighbour.id };
  const others = members.filter(({ id }) => id !== conversation.id);
  return { beforeConversationId: others[others.findIndex(({ id }) => id === neighbour.id) + 1]?.id ?? null };
}

export function conversationGroupChangeMembers(change: ConversationGroupChange): readonly Conversation[] {
  return change.kind === "join" ? [change.conversation] : change.members;
}

export function conversationGroupChangeLabel(change: ConversationGroupChange): string {
  switch (change.kind) {
    case "settle": return "Settled group";
    case "reopen": return "Reopened group";
    case "snooze": return "Snoozed group";
    case "pin": return change.pinned ? "Pinned group" : "Unpinned group";
    case "ungroup": return "Ungrouped";
    case "join": return "Snoozed with its group";
  }
}

export function conversationGroupChangeSubject(change: ConversationGroupChange): string {
  return change.kind === "join" ? change.conversation.title : change.group.name;
}

function memberChanged(
  change: ConversationGroupChange,
  latest: MemberState | undefined,
): boolean {
  if (!latest) return false;
  if (change.kind === "ungroup") return !latest.group;
  if (latest.archivedAt !== null) return false;
  switch (change.kind) {
    case "settle": return latest.settledAt !== null;
    case "reopen": return latest.settledAt === null;
    case "snooze": return sameInstant(latest.snoozedUntil, change.until);
    case "pin": return Boolean(latest.pinnedAt) === change.pinned;
    case "join": return sameInstant(latest.snoozedUntil, change.until) && latest.group?.id === change.groupId;
  }
}

export function conversationGroupChangeHolds(
  change: ConversationGroupChange,
  conversations: readonly MemberState[],
): boolean {
  const latest = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  return conversationGroupChangeMembers(change)
    .every((member) => memberChanged(change, latest.get(member.id)));
}
