import type { WorkIndexItem } from "../hooks/useSidebarWorkIndex";
import { isOpenWorkSection } from "./sidebarGroups";

export type SelectionGesture = "toggle" | "range";

export interface SelectionModifiers {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export function selectionGesture(
  { ctrlKey, metaKey, shiftKey }: SelectionModifiers,
  platform: string,
): SelectionGesture | "ignore" | null {
  if (platform === "darwin" && ctrlKey) return "ignore";
  if (shiftKey) return "range";
  return (platform === "darwin" ? metaKey : ctrlKey) ? "toggle" : null;
}

export function chatCount(count: number): string {
  return `${count} ${count === 1 ? "chat" : "chats"}`;
}

export function selectionRange(order: readonly string[], from: string | null, to: string): readonly string[] {
  const end = order.indexOf(to);
  const start = from === null ? -1 : order.indexOf(from);
  if (start < 0) return [to];
  return order.slice(Math.min(start, end), Math.max(start, end) + 1);
}

export function selectionDropRefusal(
  items: readonly WorkIndexItem[],
  conversationIds: readonly string[],
  { online, watching }: { online: boolean; watching: (conversationId: string) => boolean },
): string | null {
  if (!online) return "Not connected";
  if (conversationIds.some(watching)) return "A watcher can’t join a group";
  const dragged = new Set(conversationIds);
  const rows = items.flatMap((item) => (item.kind === "thread" && dragged.has(item.conversation.id) ? [item] : []));
  if (rows.some(({ sectionId }) => !isOpenWorkSection(sectionId))) return "Settled and snoozed chats can’t be moved";
  const hasGroup = rows.some(({ member }) => member)
    || items.some((item) => item.kind === "group" && isOpenWorkSection(item.block.sectionId));
  return hasGroup ? null : "No group to move them to";
}
