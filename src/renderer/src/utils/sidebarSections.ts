import type { ConversationGroup } from "@shared/conversation-groups";

import {
  compareGroupMembers,
  entryThreads,
  groupBlockKey,
  groupDifferences,
  type SidebarGroupBlock,
  type SidebarSectionEntry,
} from "./sidebarGroups";
import {
  isWorkingSignal,
  needsYou,
  workSignal,
  type SidebarThreadView,
  type SidebarWorkSectionId,
} from "./sidebarModel";

export interface SidebarWorkSection {
  id: SidebarWorkSectionId;
  label: string;
  threads: SidebarThreadView[];
  entries: SidebarSectionEntry[];
}

export function workSectionCount({ id, threads }: Pick<SidebarWorkSection, "id" | "threads">): number {
  return id === "needs-you" ? threads.filter(needsYou).length : threads.length;
}

type WorkArea = "open" | "snoozed" | "done";

interface WorkSeat {
  sectionId: SidebarWorkSectionId;
  tier: number;
  rank: number;
}

interface GroupSeat extends WorkSeat {
  group: ConversationGroup;
}

export interface WorkSeats {
  groups: ReadonlyMap<string, GroupSeat>;
  chats: ReadonlyMap<string, WorkSeat>;
}

const SECTION_LABELS: ReadonlyArray<readonly [SidebarWorkSectionId, string]> = [
  ["needs-you", "Needs you"],
  ["idle", "Idle"],
  ["working", "Working"],
  ["snoozed", "Snoozed"],
  ["done", "Settled"],
];

export function workArea(thread: SidebarThreadView, now: number): WorkArea | null {
  const { conversation, hidden, settled } = thread;
  const working = isWorkingSignal(workSignal(thread));
  if (
    conversation.snoozedUntil
    && Date.parse(conversation.snoozedUntil) > now
    && !thread.needsAttention
    && !working
  ) return "snoozed";
  if (hidden) return null;
  return settled && !working && !thread.pullRequestAlert ? "done" : "open";
}

function entryTier({ conversation, needsAttention }: SidebarThreadView): number {
  return needsAttention ? 0 : conversation.pinnedAt ? 1 : 2;
}

function looseSection(thread: SidebarThreadView, area: WorkArea): SidebarWorkSectionId {
  if (area !== "open") return area;
  if (needsYou(thread)) return "needs-you";
  return isWorkingSignal(workSignal(thread)) ? "working" : "idle";
}

function groupSection(thread: SidebarThreadView, area: WorkArea): SidebarWorkSectionId {
  if (area !== "open") return area;
  return needsYou(thread) ? "needs-you" : "idle";
}

function groupSeatKey(area: WorkArea, groupId: string): string {
  return `${area}\0${groupId}`;
}

export function seatWork(threads: readonly SidebarThreadView[], now = Date.now()): WorkSeats {
  const groups = new Map<string, GroupSeat>();
  const chats = new Map<string, WorkSeat>();
  threads.forEach((thread, rank) => {
    const area = workArea(thread, now);
    if (area === null) return;
    const tier = entryTier(thread);
    chats.set(thread.conversation.id, { sectionId: looseSection(thread, area), tier, rank });
    const group = thread.conversation.group;
    if (!group) return;
    const key = groupSeatKey(area, group.id);
    const sectionId = groupSection(thread, area);
    const seat = groups.get(key);
    if (!seat) {
      groups.set(key, { group: { id: group.id, name: group.name }, sectionId, tier, rank });
      return;
    }
    seat.tier = Math.min(seat.tier, tier);
    if (sectionId === "needs-you") seat.sectionId = sectionId;
  });
  return { groups, chats };
}

interface SeatedEntry {
  seat: WorkSeat;
  entry: SidebarSectionEntry;
}

function compareSeated(left: SeatedEntry, right: SeatedEntry): number {
  return left.seat.tier - right.seat.tier
    || Number(right.entry.kind === "group") - Number(left.entry.kind === "group")
    || left.seat.rank - right.seat.rank;
}

export function listWork(
  seats: WorkSeats,
  threads: readonly SidebarThreadView[],
  now = Date.now(),
): SidebarWorkSection[] {
  const seated = new Map<SidebarWorkSectionId, SeatedEntry[]>(SECTION_LABELS.map(([id]) => [id, []]));
  const blocks = new Map<string, SidebarGroupBlock>();
  for (const [key, seat] of seats.groups) {
    const block: SidebarGroupBlock = {
      key: groupBlockKey(seat.sectionId, seat.group.id),
      group: seat.group,
      sectionId: seat.sectionId,
      members: [],
      differs: { branch: false, provider: false },
    };
    blocks.set(key, block);
    seated.get(seat.sectionId)!.push({ seat, entry: { kind: "group", block } });
  }
  threads.forEach((thread, rank) => {
    const area = workArea(thread, now);
    if (area === null) return;
    const group = thread.conversation.group;
    const block = group ? blocks.get(groupSeatKey(area, group.id)) : undefined;
    if (block) {
      block.members.push(thread);
      return;
    }
    const seat = seats.chats.get(thread.conversation.id)
      ?? { sectionId: looseSection(thread, area), tier: entryTier(thread), rank };
    seated.get(seat.sectionId)!.push({ seat, entry: { kind: "thread", thread } });
  });
  for (const block of blocks.values()) {
    block.members.sort(compareGroupMembers);
    block.differs = groupDifferences(block.members);
  }
  return SECTION_LABELS.map(([id, label]) => {
    const entries = seated.get(id)!.sort(compareSeated).map(({ entry }) => entry);
    return {
      id,
      label,
      entries,
      threads: entries.flatMap(entryThreads),
    };
  });
}

export function groupWorkThreads(threads: readonly SidebarThreadView[], now = Date.now()): SidebarWorkSection[] {
  return listWork(seatWork(threads, now), threads, now);
}
