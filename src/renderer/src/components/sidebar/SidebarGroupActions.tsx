import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { AppSnapshot, Conversation, Project, ServerEvent, WorkspaceRun } from "@shared/contracts";
import {
  conversationGroupNameFromTitle,
  type ConversationGroup,
  type ConversationGroupSnooze,
} from "@shared/conversation-groups";
import { isListedConversation } from "@shared/conversation-listing";

import { useStableActions } from "../../hooks/useStableController";
import type { NewConversationLocation } from "../../lib/newConversation";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import {
  conversationGroupChangeMembers,
  conversationGroupChoices,
  conversationGroupMembers,
  conversationGroupMove,
  conversationGroupPlan,
  type ConversationGroupChange,
} from "../../utils/conversationGroupChanges";
import type { ConversationGroupMenu } from "../ConversationActionsMenu";

export type SidebarGroupEvent =
  | { kind: "started" | "start-failed"; groupId: string }
  | { kind: "changed"; change: ConversationGroupChange };

export interface SidebarGroupActions {
  set: (
    conversation: Conversation,
    group: ConversationGroup | null,
    placement?: { beforeConversationId: string | null },
  ) => Promise<void>;
  start: (conversation: Conversation) => void;
  rename: (group: ConversationGroup, name: string) => void;
  createChat: (project: Project, group: ConversationGroup) => void;
  move: (conversation: Conversation, step: -1 | 1) => void;
  pin: (group: ConversationGroup, pinned: boolean) => void;
  settle: (group: ConversationGroup) => void;
  reopen: (group: ConversationGroup) => void;
  snooze: (group: ConversationGroup, until: string | null) => void;
  ungroup: (group: ConversationGroup) => void;
  revert: (change: ConversationGroupChange) => void;
  subscribe: (listener: (event: SidebarGroupEvent) => void) => () => void;
}

const NO_CONVERSATIONS: readonly Conversation[] = [];
const NO_RUNS: readonly WorkspaceRun[] = [];

export const SidebarGroupActionsContext = createContext<SidebarGroupActions | null>(null);
export const SidebarGroupConversationsContext = createContext<readonly Conversation[]>(NO_CONVERSATIONS);

export function useSidebarGroupActions(): SidebarGroupActions | null {
  return useContext(SidebarGroupActionsContext);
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
    actions && conversation && conversation.archivedAt === null && isListedConversation(conversation)
      ? conversationGroupMenu(actions, conversations, conversation, Date.now())
      : undefined
  ), [actions, conversation, conversations]);
}

function stillAhead(until: string | null | undefined): string | null {
  return until && Date.parse(until) > Date.now() ? until : null;
}

function label({ id, name }: ConversationGroup): ConversationGroup {
  return { id, name };
}

export function SidebarGroupActionsProvider({
  snapshot,
  run,
  createConversation,
  children,
}: {
  snapshot: AppSnapshot | null;
  run: (key: string, command: CommandWithoutId, options?: { passive?: boolean }) => Promise<ServerEvent>;
  createConversation: (
    project?: Project | null,
    location?: NewConversationLocation,
    options?: { group?: ConversationGroup },
  ) => void;
  children: ReactNode;
}): React.JSX.Element {
  const [listeners] = useState(() => new Set<(event: SidebarGroupEvent) => void>());
  const conversations: readonly Conversation[] = snapshot?.conversations ?? NO_CONVERSATIONS;
  const runs = snapshot?.runs ?? NO_RUNS;
  const emit = (event: SidebarGroupEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };
  const changed = (change: ConversationGroupChange): void => emit({ kind: "changed", change });
  const send = (command: CommandWithoutId): Promise<ServerEvent> => run(command.type, command, { passive: true });
  const quietly = (command: CommandWithoutId): void => {
    void send(command).catch(() => undefined);
  };
  const write = (
    conversation: Conversation,
    group: ConversationGroup | null,
    placement?: { beforeConversationId: string | null },
    expectedGroupId: string | null = conversation.group?.id ?? null,
  ): Promise<ServerEvent> => send({
    type: "conversation.group.set",
    payload: {
      conversationId: conversation.id,
      group,
      expectedGroupId,
      ...(placement ? { beforeConversationId: placement.beforeConversationId } : {}),
    },
  });
  const announceSnooze = (response: ServerEvent, before: readonly Conversation[]): void => {
    const snoozed: ConversationGroupSnooze | null = response.type === "request.result"
      && response.result.kind === "conversation.group.changed"
      ? response.result.snoozed
      : null;
    const conversation = snoozed ? before.find(({ id }) => id === snoozed.conversationId) : undefined;
    if (snoozed && conversation) {
      changed({ kind: "join", conversation, groupId: snoozed.groupId, until: snoozed.until });
    }
  };
  const update = (conversation: Conversation, payload: { pinned?: boolean; snoozedUntil?: string | null }): void => {
    quietly({ type: "conversation.update", payload: { conversationId: conversation.id, ...payload } });
  };
  const settleChat = (conversation: Conversation, settled: boolean): void => {
    quietly({
      type: settled ? "conversation.settle" : "conversation.unsettle",
      payload: { conversationId: conversation.id },
    });
  };
  const plan = (group: ConversationGroup) => (
    conversationGroupPlan(conversationGroupMembers(conversations, group.id), runs, Date.now())
  );
  const regroup = async (group: ConversationGroup, members: readonly Conversation[]): Promise<void> => {
    for (const member of members) await write(member, group, undefined, null).catch(() => undefined);
  };
  const leaveJoined = async (before: Conversation, joinedGroupId: string): Promise<void> => {
    const previous = before.group;
    const next = previous
      ? conversationGroupMembers(conversations, previous.id)
        .find(({ id, group }) => id !== before.id && group!.order > previous.order)
      : undefined;
    await write(
      before,
      previous ? label(previous) : null,
      previous ? { beforeConversationId: next?.id ?? null } : undefined,
      joinedGroupId,
    );
    update(before, { snoozedUntil: stillAhead(before.snoozedUntil) });
  };

  const actions = useStableActions<SidebarGroupActions>({
    set: async (conversation, group, placement) => {
      announceSnooze(await write(conversation, group, placement), [conversation]);
    },
    start: (conversation) => {
      const group = { id: crypto.randomUUID(), name: conversationGroupNameFromTitle(conversation.title) };
      emit({ kind: "started", groupId: group.id });
      void write(conversation, group).catch(() => emit({ kind: "start-failed", groupId: group.id }));
    },
    rename: (group, name) => {
      const before = conversationGroupMembers(conversations, group.id);
      void send({ type: "conversation.group.rename", payload: { groupId: group.id, name } })
        .then((response) => announceSnooze(response, before))
        .catch(() => undefined);
    },
    createChat: (project, group) => {
      createConversation(project, { kind: "defaults" }, { group: label(group) });
    },
    move: (conversation, step) => {
      const placement = conversationGroupMove(conversations, conversation, step, Date.now());
      if (placement && conversation.group) {
        void write(conversation, label(conversation.group), placement).catch(() => undefined);
      }
    },
    pin: (group, pinned) => {
      const members = plan(group).members
        .filter(({ archivedAt, pinnedAt }) => archivedAt === null && Boolean(pinnedAt) !== pinned);
      for (const member of members) update(member, { pinned });
      if (members.length > 0) changed({ kind: "pin", group: label(group), members, pinned });
    },
    settle: (group) => {
      const members = plan(group).settle;
      for (const member of members) settleChat(member, true);
      if (members.length > 0) changed({ kind: "settle", group: label(group), members });
    },
    reopen: (group) => {
      const members = plan(group).reopen;
      for (const member of members) settleChat(member, false);
      if (members.length > 0) changed({ kind: "reopen", group: label(group), members });
    },
    snooze: (group, until) => {
      const { snooze, unsnooze } = plan(group);
      const members = until === null ? unsnooze : snooze;
      for (const member of members) update(member, { snoozedUntil: until });
      if (until !== null && members.length > 0) changed({ kind: "snooze", group: label(group), members, until });
    },
    ungroup: (group) => {
      const members = conversationGroupMembers(conversations, group.id);
      quietly({ type: "conversation.group.dissolve", payload: { groupId: group.id } });
      if (members.length > 0) changed({ kind: "ungroup", group: label(group), members });
    },
    revert: (change) => {
      const present = new Set(conversations.map(({ id }) => id));
      const members = conversationGroupChangeMembers(change).filter(({ id }) => present.has(id));
      switch (change.kind) {
        case "settle":
        case "reopen":
          for (const member of members) settleChat(member, change.kind === "reopen");
          return;
        case "snooze":
          for (const member of members) update(member, { snoozedUntil: stillAhead(member.snoozedUntil) });
          return;
        case "pin":
          for (const member of members) update(member, { pinned: !change.pinned });
          return;
        case "ungroup":
          void regroup(change.group, members);
          return;
        case "join":
          for (const member of members) void leaveJoined(member, change.groupId).catch(() => undefined);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  return (
    <SidebarGroupActionsContext.Provider value={actions}>
      <SidebarGroupConversationsContext.Provider value={conversations}>
        {children}
      </SidebarGroupConversationsContext.Provider>
    </SidebarGroupActionsContext.Provider>
  );
}
