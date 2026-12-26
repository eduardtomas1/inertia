import { useContext, useMemo } from "react";
import type { Conversation } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";
import { isListedConversation } from "@shared/conversation-listing";

import { conversationGroupMove } from "../../utils/conversationGroupChanges";
import { listedGroups } from "../../utils/sidebarGroups";
import {
  SidebarGroupConversationsContext,
  useSidebarGroupActions,
  type SidebarGroupActions,
} from "./SidebarGroupActions";

export interface ConversationGroupChoice extends ConversationGroup {
  snoozed: boolean;
}

export interface ConversationGroupMenu {
  groups: readonly ConversationGroupChoice[];
  onJoin: (group: ConversationGroupChoice) => void;
  onNew: () => void;
  onLeave: () => void;
  onMoveUp: (() => void) | undefined;
  onMoveDown: (() => void) | undefined;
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
        .every(({ snoozedUntil }) => Boolean(snoozedUntil) && Date.parse(snoozedUntil!) > now),
    }));
}

export function conversationGroupMenu(
  actions: SidebarGroupActions,
  conversations: readonly Conversation[],
  conversation: Conversation,
  now: number,
): ConversationGroupMenu {
  const join = (group: ConversationGroup | null): void => {
    void actions.set(conversation, group).catch(() => undefined);
  };
  const mover = (step: -1 | 1): (() => void) | undefined => (
    conversationGroupMove(conversations, conversation, step, now) ? () => actions.move(conversation, step) : undefined
  );
  return {
    groups: conversationGroupChoices(conversations, conversation, now),
    onJoin: ({ id, name }) => join({ id, name }),
    onNew: () => actions.start(conversation),
    onLeave: () => join(null),
    onMoveUp: mover(-1),
    onMoveDown: mover(1),
  };
}

export function useConversationGroupMenu(conversation: Conversation | null): ConversationGroupMenu | undefined {
  const actions = useSidebarGroupActions();
  const conversations = useContext(SidebarGroupConversationsContext);
  return useMemo(() => (
    actions
    && conversation
    && conversation.archivedAt === null
    && isListedConversation(conversation)
    && conversations.some(({ id }) => id === conversation.id)
      ? conversationGroupMenu(actions, conversations, conversation, Date.now())
      : undefined
  ), [actions, conversation, conversations]);
}
