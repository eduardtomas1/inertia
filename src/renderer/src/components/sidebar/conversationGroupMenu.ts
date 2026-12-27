import { useContext, useMemo } from "react";
import type { Conversation, WorkspaceRun } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";
import { isListedConversation } from "@shared/conversation-listing";

import { conversationsListedWith } from "../../utils/conversationGroupPlan";
import { requestInSidebar } from "../../utils/sidebarRequests";
import { listedGroups } from "../../utils/sidebarGroups";
import { sidebarThreadView } from "../../utils/sidebarModel";
import { workArea } from "../../utils/sidebarSections";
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
  runs: readonly WorkspaceRun[],
  currentGroupId: string | undefined,
  now: number,
): ConversationGroupChoice[] {
  return listedGroups(conversations)
    .filter(({ id, open }) => open && id !== currentGroupId)
    .map(({ id, name }) => ({
      id,
      name,
      snoozed: conversations
        .filter((member) => member.group?.id === id && member.archivedAt === null && member.settledAt === null)
        .every((member) => workArea(sidebarThreadView(member, null, runs), now) === "snoozed"),
    }));
}

interface ConversationGroupMenuInput {
  actions: SidebarGroupActions;
  conversations: readonly Conversation[];
  runs: readonly WorkspaceRun[];
  conversation: Conversation;
  now: number;
  among?: readonly Pick<Conversation, "id">[] | undefined;
}

export function conversationGroupMenu({
  actions,
  conversations,
  runs,
  conversation,
  now,
  among,
}: ConversationGroupMenuInput): ConversationGroupMenu {
  const join = (group: ConversationGroup | null): void => {
    void actions.set(conversation, group).catch(() => undefined);
  };
  const siblings = among ?? conversationsListedWith(conversation, conversations, runs, now);
  const index = siblings.findIndex(({ id }) => id === conversation.id);
  const mover = (offset: -1 | 1): (() => void) | undefined => (
    index >= 0 && siblings[index + offset]
      ? () => actions.move(conversation, offset, siblings)
      : undefined
  );
  return {
    groups: conversationGroupChoices(conversations, runs, conversation.group?.id, now),
    onJoin: ({ id, name }) => join({ id, name }),
    onNew: () => requestInSidebar({
      kind: "create-group",
      conversationId: conversation.id,
      currentGroupId: conversation.group?.id ?? null,
    }),
    onLeave: () => join(null),
    onMoveUp: mover(-1),
    onMoveDown: mover(1),
  };
}

export function useConversationGroupMenu(
  conversation: Conversation | null,
  runs: readonly WorkspaceRun[],
  among?: readonly Pick<Conversation, "id">[],
): ConversationGroupMenu | undefined {
  const actions = useSidebarGroupActions();
  const conversations = useContext(SidebarGroupConversationsContext);
  return useMemo(() => (
    actions
    && conversation
    && conversation.archivedAt === null
    && isListedConversation(conversation)
    && conversations.some(({ id }) => id === conversation.id)
      ? conversationGroupMenu({ actions, conversations, runs, conversation, now: Date.now(), among })
      : undefined
  ), [actions, among, conversation, conversations, runs]);
}
