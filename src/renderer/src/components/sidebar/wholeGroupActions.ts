import type { Conversation } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";
import type { ConversationSelectionChange } from "@shared/conversation-selection";
import { threadSnoozePresets } from "@shared/thread-organization";

import {
  conversationGroupMembers,
  conversationGroupPlan,
  type ConversationGroupPlan,
} from "../../utils/conversationGroupPlan";
import { changeSelection, type SelectionNotice } from "./selectionActions";
import { groupChangeResult, type SidebarGroupActions } from "./SidebarGroupActions";

export interface WholeGroupActions {
  pin: (pinned: boolean) => void;
  settle: () => void;
  reopen: () => void;
  snooze: (presetId: string) => void;
  wake: () => void;
  ungroup: () => void;
}

export function wholeGroupActions(actions: SidebarGroupActions, group: ConversationGroup): WholeGroupActions {
  const members = (): Conversation[] => conversationGroupMembers(actions.chats().conversations, group.id);
  const plan = (): ConversationGroupPlan => conversationGroupPlan(members(), actions.chats().runs, Date.now());
  const change = (conversations: readonly Conversation[], value: ConversationSelectionChange, label: string): void => {
    if (conversations.length === 0) return;
    const notice: SelectionNotice = { label, subject: group.name };
    void changeSelection(actions, conversations, value, notice).catch(() => undefined);
  };

  return {
    pin: (pinned) => change(
      members().filter(({ pinnedAt }) => Boolean(pinnedAt) !== pinned),
      { kind: "pin", pinned },
      pinned ? "Pinned group" : "Unpinned group",
    ),
    settle: () => change(plan().settle, { kind: "settle", settled: true }, "Settled group"),
    reopen: () => change(plan().reopen, { kind: "settle", settled: false }, "Reopened group"),
    snooze: (presetId) => {
      const until = threadSnoozePresets(new Date()).find(({ id }) => id === presetId)?.until;
      if (until) change(plan().snooze, { kind: "snooze", until }, "Snoozed group");
    },
    wake: () => change(plan().unsnooze, { kind: "snooze", until: null }, "Unsnoozed group"),
    ungroup: () => {
      const [conversation] = members();
      void actions.send({ type: "conversation.group.dissolve", payload: { groupId: group.id } }).then((response) => {
        const previous = groupChangeResult(response)?.previous;
        if (!previous || !conversation) return;
        const ungrouped = new Set(previous.members.map(({ conversationId }) => conversationId));
        actions.offerUndo({
          label: "Ungrouped",
          subject: group.name,
          conversation,
          holds: (latest) => latest.some(({ id, group: current }) => ungrouped.has(id) && !current),
          revert: () => {
            void actions.send({ type: "conversation.group.restore", payload: { previous, leavingGroupId: null } })
              .catch(() => undefined);
          },
        });
      }, () => undefined);
    },
  };
}
