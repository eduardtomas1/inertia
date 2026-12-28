import type { Conversation } from "@shared/contracts";
import { conversationGroupNameFromTitle, type ConversationGroup } from "@shared/conversation-groups";
import type {
  ConversationSelectionAnchor,
  ConversationSelectionChange,
  ConversationSelectionResult,
} from "@shared/conversation-selection";

import { chatCount } from "../../utils/sidebarSelection";
import { sameInstant } from "../../utils/snoozeTimes";
import type { GroupChatState, SidebarGroupActions } from "./SidebarGroupActions";

export interface SelectionNotice {
  label: string;
  subject: string;
}

type GroupChange = Extract<ConversationSelectionChange, { kind: "group" }>;

function holds(chat: GroupChatState, change: ConversationSelectionChange): boolean {
  if (chat.archivedAt !== null) return false;
  if (change.kind === "pin") return Boolean(chat.pinnedAt) === change.pinned;
  if (change.kind === "settle") return (chat.settledAt !== null) === change.settled;
  if (change.kind === "snooze") return sameInstant(chat.snoozedUntil, change.until);
  return (chat.group?.id ?? null) === (change.group?.id ?? null);
}

function groupLabel(chats: string, { group }: GroupChange, { previous, snoozedWithGroup }: ConversationSelectionResult): string {
  const left = previous.map((place) => place.group);
  if (!group) {
    const [first] = left;
    return `Removed ${chats} from ${left.every((place) => place?.id === first?.id) ? first?.name ?? "group" : "their groups"}`;
  }
  const reordered = left.every((place) => place?.id === group.id);
  return `Moved ${chats} ${reordered ? "in" : "to"} ${group.name}${snoozedWithGroup ? ", snoozed" : ""}`;
}

function changeLabel(chats: string, change: ConversationSelectionChange, result: ConversationSelectionResult): string {
  if (change.kind === "group") return groupLabel(chats, change, result);
  if (change.kind === "pin") return `${change.pinned ? "Pinned" : "Unpinned"} ${chats}`;
  if (change.kind === "settle") return `${change.settled ? "Settled" : "Reopened"} ${chats}`;
  return `${change.until ? "Snoozed" : "Unsnoozed"} ${chats}`;
}

export async function changeSelection(
  actions: SidebarGroupActions,
  conversations: readonly Conversation[],
  change: ConversationSelectionChange,
  notice?: SelectionNotice,
): Promise<void> {
  const response = await actions.send({
    type: "conversation.selection.change",
    payload: { conversationIds: conversations.map(({ id }) => id), change },
  });
  if (response.type !== "request.result" || response.result.kind !== "conversation.selection.changed") return;
  const { result } = response;
  const { previous, snoozedWithGroup } = result;
  const places = new Map(previous.map((place) => [place.conversationId, place]));
  const changed = conversations.filter(({ id }) => places.has(id));
  const [conversation] = changed;
  if (!conversation) return;
  actions.offerUndo({
    ...(notice ?? {
      label: changeLabel(chatCount(changed.length), change, {
        ...result,
        previous: changed.map(({ id }) => places.get(id)!),
      }),
      subject: "",
    }),
    conversation,
    holds: (latest) => {
      const byId = new Map(latest.map((chat) => [chat.id, chat]));
      return changed.some(({ id }) => {
        const chat = byId.get(id);
        return chat !== undefined && holds(chat, change);
      });
    },
    revert: () => {
      void actions.send({
        type: "conversation.selection.restore",
        payload: { change, snoozedWithGroup, previous, ...(result.contextUndoId ? { contextUndoId: result.contextUndoId } : {}) },
      }).catch(() => undefined);
    },
  });
}

export function moveSelection(
  actions: SidebarGroupActions,
  conversations: readonly Conversation[],
  group: ConversationGroup | null,
  anchor: ConversationSelectionAnchor | null = null,
): Promise<void> {
  return changeSelection(actions, conversations, {
    kind: "group",
    group: group && { id: group.id, name: group.name },
    anchor,
  });
}

export function startGroupWith(actions: SidebarGroupActions, conversations: readonly Conversation[]): void {
  const [first] = conversations;
  if (!first) return;
  const group = { id: crypto.randomUUID(), name: conversationGroupNameFromTitle(first.title) };
  actions.starting(group.id, first.id, moveSelection(actions, conversations, group));
}

export function stepSelection(
  actions: SidebarGroupActions,
  members: readonly Conversation[],
  selected: ReadonlySet<string>,
  offset: -1 | 1,
): void {
  const moving = members.filter(({ id }) => selected.has(id));
  const group = moving[0]?.group;
  if (!group || moving.length !== selected.size) return;
  const others = members.filter(({ id }) => !selected.has(id));
  const edge = members.indexOf(moving.at(offset < 0 ? 0 : -1)!);
  const above = members.slice(0, edge).filter(({ id }) => !selected.has(id)).length;
  const neighbour = others[offset < 0 ? above - 1 : above];
  if (!neighbour) return;
  void moveSelection(actions, moving, group, {
    conversationId: neighbour.id,
    side: offset < 0 ? "before" : "after",
  }).catch(() => undefined);
}
