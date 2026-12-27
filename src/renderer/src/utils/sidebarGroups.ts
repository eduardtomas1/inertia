import type { Conversation } from "@shared/contracts";
import { compareConversationGroupNames, type ConversationGroup } from "@shared/conversation-groups";

import { EN_COLLATOR } from "./fastCompare";
import type { SidebarThreadView, SidebarWorkSectionId } from "./sidebarModel";

const OPEN_SECTIONS: ReadonlySet<SidebarWorkSectionId> = new Set(["needs-you", "idle", "working"]);

export interface SidebarGroupDifferences {
  branch: boolean;
  provider: boolean;
}

export interface SidebarGroupBlock {
  key: string;
  group: ConversationGroup;
  sectionId: SidebarWorkSectionId;
  members: SidebarThreadView[];
  differs: SidebarGroupDifferences;
}

export type SidebarSectionEntry =
  | { kind: "group"; block: SidebarGroupBlock }
  | { kind: "thread"; thread: SidebarThreadView };

export interface SidebarListedGroup extends ConversationGroup {
  memberCount: number;
  open: boolean;
}

export interface SidebarGroupPreview {
  conversationIds: readonly string[];
  group: ConversationGroup | null;
  beforeConversationId: string | null;
}

export function isOpenWorkSection(sectionId: SidebarWorkSectionId): boolean {
  return OPEN_SECTIONS.has(sectionId);
}

export function groupBlockKey(sectionId: SidebarWorkSectionId, groupId: string): string {
  return OPEN_SECTIONS.has(sectionId) ? groupId : `${sectionId}:${groupId}`;
}

export function groupStartsCollapsed(sectionId: SidebarWorkSectionId): boolean {
  return !isOpenWorkSection(sectionId);
}

export function entryThreads(entry: SidebarSectionEntry): readonly SidebarThreadView[] {
  return entry.kind === "group" ? entry.block.members : [entry.thread];
}

export function compareGroupMembers(left: SidebarThreadView, right: SidebarThreadView): number {
  return (left.conversation.group?.order ?? 0) - (right.conversation.group?.order ?? 0)
    || EN_COLLATOR.compare(left.conversation.createdAt, right.conversation.createdAt)
    || EN_COLLATOR.compare(left.conversation.id, right.conversation.id);
}

function branchIdentity({ branch, worktreePath }: Conversation): string {
  return branch ?? (worktreePath ? "\0worktree" : "");
}

function differs<T>(members: readonly SidebarThreadView[], value: (conversation: Conversation) => T): boolean {
  const first = members[0];
  return first !== undefined
    && members.some(({ conversation }) => value(conversation) !== value(first.conversation));
}

export function groupDifferences(members: readonly SidebarThreadView[]): SidebarGroupDifferences {
  return {
    branch: differs(members, branchIdentity),
    provider: differs(members, ({ providerId }) => providerId),
  };
}

export function groupExpanded(toggles: ReadonlySet<string>, key: string, startsCollapsed: boolean): boolean {
  return toggles.has(key) === startsCollapsed;
}

export function lookalikeDifferences(
  threads: readonly SidebarThreadView[],
): ReadonlyMap<string, SidebarGroupDifferences> {
  const alike = new Map<string, SidebarThreadView[]>();
  for (const thread of threads) {
    const { group, projectId, title } = thread.conversation;
    if (group) continue;
    const key = `${projectId}\0${title}`;
    const bucket = alike.get(key);
    if (bucket) bucket.push(thread);
    else alike.set(key, [thread]);
  }
  const differences = new Map<string, SidebarGroupDifferences>();
  for (const bucket of alike.values()) {
    if (bucket.length < 2) continue;
    const difference = groupDifferences(bucket);
    if (!difference.branch && !difference.provider) continue;
    for (const { conversation } of bucket) differences.set(conversation.id, difference);
  }
  return differences;
}

export function listedGroups(conversations: readonly Conversation[]): SidebarListedGroup[] {
  const groups = new Map<string, SidebarListedGroup>();
  for (const conversation of conversations) {
    const group = conversation.group;
    if (!group || conversation.archivedAt !== null) continue;
    const listed = groups.get(group.id) ?? { id: group.id, name: group.name, memberCount: 0, open: false };
    listed.memberCount += 1;
    listed.open ||= conversation.settledAt === null;
    groups.set(group.id, listed);
  }
  return [...groups.values()].sort((left, right) => (
    compareConversationGroupNames(left.name, right.name)
    || EN_COLLATOR.compare(left.id, right.id)
  ));
}

export function applyGroupPreview(
  threads: readonly SidebarThreadView[],
  preview: SidebarGroupPreview | null,
): readonly SidebarThreadView[] {
  if (!preview) return threads;
  const byId = new Map(threads.map((thread) => [thread.conversation.id, thread]));
  const dragged = preview.conversationIds.flatMap((id) => byId.get(id) ?? []);
  if (dragged.length === 0) return threads;
  const moving = new Set(dragged);
  const target = preview.group;
  if (!target) {
    if (!dragged.some(({ conversation }) => conversation.group)) return threads;
    return threads.map((thread) => (moving.has(thread) && thread.conversation.group
      ? { ...thread, conversation: { ...thread.conversation, group: null } }
      : thread));
  }
  const others = threads
    .filter((thread) => thread.conversation.group?.id === target.id && !moving.has(thread))
    .sort(compareGroupMembers);
  const anchor = preview.beforeConversationId === null
    ? -1
    : others.findIndex(({ conversation }) => conversation.id === preview.beforeConversationId);
  const index = anchor < 0 ? others.length : anchor;
  const ordered = [...others.slice(0, index), ...dragged, ...others.slice(index)];
  const orders = new Map(ordered.map(({ conversation }, position) => [conversation.id, position + 1]));
  return threads.map((thread) => {
    const order = orders.get(thread.conversation.id);
    if (order === undefined) return thread;
    const current = thread.conversation.group;
    if (current?.id === target.id && current.name === target.name && current.order === order) return thread;
    return { ...thread, conversation: { ...thread.conversation, group: { ...target, order } } };
  });
}
