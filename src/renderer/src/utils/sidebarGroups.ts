import type { Conversation } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";

import { EN_COLLATOR } from "./fastCompare";
import type {
  SidebarThreadStatus,
  SidebarThreadView,
  SidebarWorkSectionId,
} from "./sidebarModel";

const OPEN_SECTIONS: ReadonlySet<SidebarWorkSectionId> = new Set(["needs-you", "idle", "working"]);
const URGENT_STATUSES: readonly SidebarThreadStatus[] = ["approval", "input", "failed", "limited", "working", "waiting"];

export interface SidebarGroupDifferences {
  project: boolean;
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
  conversationId: string;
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

function entryTier({ conversation, needsAttention }: SidebarThreadView): number {
  return needsAttention ? 0 : conversation.pinnedAt ? 1 : 2;
}

export function entryThreads(entry: SidebarSectionEntry): readonly SidebarThreadView[] {
  return entry.kind === "group" ? entry.block.members : [entry.thread];
}

function compareMembers(left: SidebarThreadView, right: SidebarThreadView): number {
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

export function lookalikeDifferences(
  threads: readonly SidebarThreadView[],
): ReadonlyMap<string, Pick<SidebarGroupDifferences, "branch" | "provider">> {
  const alike = new Map<string, SidebarThreadView[]>();
  for (const thread of threads) {
    const { group, projectId, title } = thread.conversation;
    if (group) continue;
    const key = `${projectId}\0${title}`;
    const bucket = alike.get(key);
    if (bucket) bucket.push(thread);
    else alike.set(key, [thread]);
  }
  const differences = new Map<string, Pick<SidebarGroupDifferences, "branch" | "provider">>();
  for (const bucket of alike.values()) {
    if (bucket.length < 2) continue;
    const difference = {
      branch: differs(bucket, branchIdentity),
      provider: differs(bucket, ({ providerId }) => providerId),
    };
    if (!difference.branch && !difference.provider) continue;
    for (const { conversation } of bucket) differences.set(conversation.id, difference);
  }
  return differences;
}

export function sectionEntries(
  sectionId: SidebarWorkSectionId,
  threads: readonly SidebarThreadView[],
): SidebarSectionEntry[] {
  if (!threads.some(({ conversation }) => conversation.group)) {
    return threads.map((thread) => ({ kind: "thread", thread }));
  }
  const blocks = new Map<string, { block: SidebarGroupBlock; tier: number; rank: number }>();
  const singles: SidebarThreadView[] = [];
  threads.forEach((thread, rank) => {
    const group = thread.conversation.group;
    if (!group) {
      singles.push(thread);
      return;
    }
    const tier = entryTier(thread);
    const placed = blocks.get(group.id);
    if (placed) {
      placed.block.members.push(thread);
      placed.tier = Math.min(placed.tier, tier);
      return;
    }
    blocks.set(group.id, {
      block: {
        key: groupBlockKey(sectionId, group.id),
        group: { id: group.id, name: group.name },
        sectionId,
        members: [thread],
        differs: { project: false, branch: false, provider: false },
      },
      tier,
      rank,
    });
  });
  const queue = [...blocks.values()].sort((left, right) => left.tier - right.tier || left.rank - right.rank);
  for (const { block } of queue) {
    block.members.sort(compareMembers);
    block.differs = {
      project: differs(block.members, ({ projectId }) => projectId),
      branch: differs(block.members, branchIdentity),
      provider: differs(block.members, ({ providerId }) => providerId),
    };
  }
  const entries: SidebarSectionEntry[] = [];
  let next = 0;
  for (const thread of singles) {
    const tier = entryTier(thread);
    while (next < queue.length && queue[next]!.tier <= tier) {
      entries.push({ kind: "group", block: queue[next]!.block });
      next += 1;
    }
    entries.push({ kind: "thread", thread });
  }
  for (; next < queue.length; next += 1) entries.push({ kind: "group", block: queue[next]!.block });
  return entries;
}

export function groupUrgentStatus(members: readonly SidebarThreadView[]): SidebarThreadStatus | null {
  for (const status of URGENT_STATUSES) {
    if (members.some((member) => member.status === status)) return status;
  }
  return members.some(({ unread }) => unread) ? "completed" : null;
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
    left.name.localeCompare(right.name, undefined, { sensitivity: "base", numeric: true })
    || EN_COLLATOR.compare(left.id, right.id)
  ));
}

export function applyGroupPreview(
  threads: readonly SidebarThreadView[],
  preview: SidebarGroupPreview | null,
): readonly SidebarThreadView[] {
  if (!preview) return threads;
  const dragged = threads.find(({ conversation }) => conversation.id === preview.conversationId);
  if (!dragged) return threads;
  const target = preview.group;
  if (!target) {
    if (!dragged.conversation.group) return threads;
    const conversation = { ...dragged.conversation, group: null };
    return threads.map((thread) => (thread === dragged ? { ...thread, conversation } : thread));
  }
  const others = threads
    .filter(({ conversation }) => conversation.group?.id === target.id && conversation.id !== preview.conversationId)
    .sort(compareMembers);
  const anchor = preview.beforeConversationId === null
    ? -1
    : others.findIndex(({ conversation }) => conversation.id === preview.beforeConversationId);
  const index = anchor < 0 ? others.length : anchor;
  const ordered = [...others.slice(0, index), dragged, ...others.slice(index)];
  const orders = new Map(ordered.map(({ conversation }, position) => [conversation.id, position + 1]));
  return threads.map((thread) => {
    const order = orders.get(thread.conversation.id);
    if (order === undefined) return thread;
    const current = thread.conversation.group;
    if (current?.id === target.id && current.name === target.name && current.order === order) return thread;
    return { ...thread, conversation: { ...thread.conversation, group: { ...target, order } } };
  });
}
