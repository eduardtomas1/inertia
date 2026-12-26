import type { ConversationGroup } from "@shared/conversation-groups";

import { isOpenWorkSection, type SidebarGroupBlock, type SidebarGroupPreview } from "./sidebarGroups";

export interface GroupDropArea {
  group: ConversationGroup;
  expanded: boolean;
  start: number;
  end: number;
  members: { conversationId: string; start: number; end: number }[];
}

export type GroupDropTarget =
  | { kind: "join"; group: ConversationGroup; beforeConversationId: string | null; folded: boolean }
  | { kind: "outside" };

interface DropSourceItem {
  kind: string;
  block?: SidebarGroupBlock;
  expanded?: boolean;
  member?: { block: SidebarGroupBlock };
  conversation?: { id: string };
}

export function groupDropAreas(
  items: readonly DropSourceItem[],
  offsets: readonly number[],
  sizeOf: (index: number) => number,
): GroupDropArea[] {
  const areas: GroupDropArea[] = [];
  items.forEach((item, index) => {
    const start = offsets[index] ?? 0;
    const end = start + sizeOf(index);
    if (item.kind === "group" && item.block && isOpenWorkSection(item.block.sectionId)) {
      areas.push({ group: item.block.group, expanded: item.expanded === true, start, end, members: [] });
      return;
    }
    const area = areas.at(-1);
    if (!item.conversation || !area || item.member?.block.group.id !== area.group.id || !isOpenWorkSection(item.member.block.sectionId)) return;
    area.end = end;
    const last = area.members.at(-1);
    if (item.kind === "watcher" && last) last.end = end;
    else area.members.push({ conversationId: item.conversation.id, start, end });
  });
  return areas;
}

export function planGroupDrop(
  drawn: readonly GroupDropArea[],
  resting: readonly GroupDropArea[],
  y: number,
  dragged: ReadonlySet<string>,
): GroupDropTarget {
  const area = drawn.find(({ start, end }) => y >= start && y < end);
  if (!area) return { kind: "outside" };
  const { group, expanded } = area;
  if (!expanded) return { kind: "join", group, beforeConversationId: null, folded: true };
  const next = resting
    .find((candidate) => candidate.group.id === group.id)
    ?.members.find((member) => !dragged.has(member.conversationId) && (member.start + member.end) / 2 >= y);
  return { kind: "join", group, beforeConversationId: next?.conversationId ?? null, folded: false };
}

export function groupDropPreview(
  target: GroupDropTarget,
  dragged: readonly { id: string; group?: ConversationGroup | null }[],
): SidebarGroupPreview | null {
  const conversationIds = dragged.map(({ id }) => id);
  if (target.kind === "join") {
    return { conversationIds, group: target.group, beforeConversationId: target.beforeConversationId };
  }
  return dragged.some(({ group }) => group) ? { conversationIds, group: null, beforeConversationId: null } : null;
}

export function sameGroupPreview(left: SidebarGroupPreview | null, right: SidebarGroupPreview | null): boolean {
  if (left === null || right === null) return left === right;
  return left.conversationIds.length === right.conversationIds.length
    && left.conversationIds.every((id, index) => id === right.conversationIds[index])
    && (left.group?.id ?? null) === (right.group?.id ?? null)
    && left.beforeConversationId === right.beforeConversationId;
}

export function autoscrollSpeed(y: number, top: number, bottom: number, edge = 40, max = 14): number {
  if (bottom - top < edge * 2) return 0;
  if (y < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.ceil(max * Math.min(1, (y - (bottom - edge)) / edge));
  return 0;
}
