import type { ConversationGroup } from "@shared/conversation-groups";

import { isOpenWorkSection, type SidebarGroupBlock, type SidebarGroupPreview } from "./sidebarGroups";

export interface GroupDropRow {
  kind: "heading" | "member" | "other";
  start: number;
  size: number;
  group?: ConversationGroup;
  conversationId?: string;
  expanded?: boolean;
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

export function groupDropRows(
  items: readonly DropSourceItem[],
  offsets: readonly number[],
  sizeOf: (index: number) => number,
): GroupDropRow[] {
  const rows: GroupDropRow[] = [];
  items.forEach((item, index) => {
    const start = offsets[index] ?? 0;
    const size = sizeOf(index);
    if (item.kind === "group" && item.block && isOpenWorkSection(item.block.sectionId)) {
      rows.push({ kind: "heading", start, size, group: item.block.group, expanded: item.expanded === true });
      return;
    }
    const block = item.member?.block;
    if (block && isOpenWorkSection(block.sectionId) && item.conversation) {
      const previous = rows.at(-1);
      if (item.kind === "watcher" && previous?.kind === "member") {
        previous.size += size;
        return;
      }
      rows.push({ kind: "member", start, size, group: block.group, conversationId: item.conversation.id });
      return;
    }
    rows.push({ kind: "other", start, size });
  });
  return rows;
}

export function planGroupDrop(
  rows: readonly GroupDropRow[],
  y: number,
  dragged: ReadonlySet<string>,
): GroupDropTarget {
  let heading: GroupDropRow | null = null;
  let members: GroupDropRow[] = [];
  let end = 0;
  const hit = (): GroupDropTarget | null => {
    if (!heading?.group || y < heading.start || y >= end) return null;
    const { expanded, group } = heading;
    if (!expanded) return { kind: "join", group, beforeConversationId: null, folded: true };
    const others = members.filter(({ conversationId }) => !dragged.has(conversationId!));
    const index = y < heading.start + heading.size
      ? 0
      : others.filter(({ start, size }) => start + size / 2 < y).length;
    return { kind: "join", group, beforeConversationId: others[index]?.conversationId ?? null, folded: false };
  };
  for (const row of rows) {
    if (row.kind === "member" && heading?.group && row.group?.id === heading.group.id) {
      members.push(row);
      end = row.start + row.size;
      continue;
    }
    const target = hit();
    if (target) return target;
    heading = row.kind === "heading" ? row : null;
    members = [];
    end = row.start + row.size;
  }
  return hit() ?? { kind: "outside" };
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
