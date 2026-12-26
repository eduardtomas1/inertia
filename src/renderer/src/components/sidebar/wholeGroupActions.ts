import type { Conversation } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";
import { threadSnoozePresets } from "@shared/thread-organization";

import type { CommandWithoutId } from "../../lib/runtimeCommands";
import {
  conversationGroupMembers,
  conversationGroupPlan,
  type ConversationGroupPlan,
} from "../../utils/conversationGroupPlan";
import { settledRestoreCommand } from "../../utils/settledRestore";
import { sameInstant, stillAhead } from "../../utils/snoozeTimes";
import { groupChangeResult, type GroupChatState, type SidebarGroupActions } from "./SidebarGroupActions";

export interface WholeGroupActions {
  pin: (pinned: boolean) => void;
  settle: () => void;
  reopen: () => void;
  snooze: (presetId: string) => void;
  wake: () => void;
  ungroup: () => void;
}

export function wholeGroupActions(actions: SidebarGroupActions, group: ConversationGroup): WholeGroupActions {
  const quietly = (command: CommandWithoutId): void => {
    void actions.send(command).catch(() => undefined);
  };
  const members = (): Conversation[] => conversationGroupMembers(actions.chats().conversations, group.id);
  const plan = (): ConversationGroupPlan => conversationGroupPlan(members(), actions.chats().runs, Date.now());
  const update = (
    conversations: readonly Conversation[],
    change: (conversation: Conversation) => { pinned?: boolean; snoozedUntil?: string | null },
  ): void => {
    for (const conversation of conversations) {
      quietly({ type: "conversation.update", payload: { conversationId: conversation.id, ...change(conversation) } });
    }
  };
  const settleEach = (conversations: readonly Conversation[], settled: boolean): void => {
    for (const { id: conversationId } of conversations) {
      quietly({ type: settled ? "conversation.settle" : "conversation.unsettle", payload: { conversationId } });
    }
  };
  const restoreSettled = (conversations: readonly Conversation[]): void => quietly(settledRestoreCommand(conversations));
  const stillPresent = (conversations: readonly Conversation[]): Conversation[] => {
    const present = new Set(actions.chats().conversations.map(({ id }) => id));
    return conversations.filter(({ id }) => present.has(id));
  };
  const offer = (
    label: string,
    changed: readonly Conversation[],
    applied: (latest: GroupChatState) => boolean,
    revert: () => void,
  ): void => {
    const [conversation] = changed;
    if (!conversation) return;
    actions.offerUndo({
      label,
      subject: group.name,
      conversation,
      holds: (latest) => {
        const byId = new Map(latest.map((chat) => [chat.id, chat]));
        return changed.every(({ id }) => {
          const chat = byId.get(id);
          return chat !== undefined && chat.archivedAt === null && applied(chat);
        });
      },
      revert,
    });
  };

  return {
    pin: (pinned) => {
      const changed = members().filter(({ pinnedAt }) => Boolean(pinnedAt) !== pinned);
      update(changed, () => ({ pinned }));
      offer(
        pinned ? "Pinned group" : "Unpinned group",
        changed,
        ({ pinnedAt }) => Boolean(pinnedAt) === pinned,
        () => update(stillPresent(changed), () => ({ pinned: !pinned })),
      );
    },
    settle: () => {
      const { settle: changed } = plan();
      settleEach(changed, true);
      offer("Settled group", changed, ({ settledAt }) => settledAt !== null, () => restoreSettled(changed));
    },
    reopen: () => {
      const { reopen: changed } = plan();
      settleEach(changed, false);
      offer("Reopened group", changed, ({ settledAt }) => settledAt === null, () => restoreSettled(changed));
    },
    snooze: (presetId) => {
      const until = threadSnoozePresets(new Date()).find(({ id }) => id === presetId)?.until;
      if (!until) return;
      const { snooze } = plan();
      update(snooze, () => ({ snoozedUntil: until }));
      offer(
        "Snoozed group",
        snooze,
        ({ snoozedUntil }) => sameInstant(snoozedUntil, until),
        () => update(stillPresent(snooze), ({ snoozedUntil }) => ({ snoozedUntil: stillAhead(snoozedUntil) })),
      );
    },
    wake: () => update(plan().unsnooze, () => ({ snoozedUntil: null })),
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
          revert: () => quietly({ type: "conversation.group.restore", payload: { previous, leavingGroupId: null } }),
        });
      }, () => undefined);
    },
  };
}
