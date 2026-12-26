import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { AppSnapshot, Conversation, Project, ServerEvent, WorkspaceRun } from "@shared/contracts";
import {
  conversationGroupNameFromTitle,
  type ConversationGroup,
  type ConversationGroupChangeResult,
} from "@shared/conversation-groups";

import { useStableActions } from "../../hooks/useStableController";
import type { NewConversationLocation } from "../../lib/newConversation";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { attachedWatcherIds } from "../../utils/attachedWatchers";
import { sameInstant, stillAhead } from "../../utils/snoozeTimes";

export type GroupChatState = Pick<
  Conversation,
  "id" | "settledAt" | "archivedAt" | "snoozedUntil" | "pinnedAt" | "group"
>;

export interface SidebarGroupUndo {
  label: string;
  subject: string;
  conversation: Conversation;
  holds: (latest: readonly GroupChatState[]) => boolean;
  revert: () => void;
}

export type SidebarGroupEvent =
  | { kind: "started"; groupId: string; conversationId: string }
  | { kind: "start-failed"; groupId: string }
  | { kind: "changed"; undo: SidebarGroupUndo };

export interface SidebarGroupActions {
  set: (
    conversation: Conversation,
    group: ConversationGroup | null,
    placement?: { beforeConversationId: string | null },
  ) => Promise<void>;
  start: (conversation: Conversation) => void;
  starting: (groupId: string, conversationId: string, work: Promise<unknown>) => void;
  rename: (group: ConversationGroup, name: string) => void;
  createChat: (project: Project, group: ConversationGroup) => void;
  move: (conversation: Conversation, offset: -1 | 1, among: readonly Pick<Conversation, "id">[]) => void;
  chats: () => { conversations: readonly Conversation[]; runs: readonly WorkspaceRun[] };
  send: (command: CommandWithoutId) => Promise<ServerEvent>;
  offerUndo: (undo: SidebarGroupUndo) => void;
  subscribe: (listener: (event: SidebarGroupEvent) => void) => () => void;
}

const NO_CONVERSATIONS: readonly Conversation[] = [];
const NO_RUNS: readonly WorkspaceRun[] = [];

export const SidebarGroupActionsContext = createContext<SidebarGroupActions | null>(null);
export const SidebarGroupConversationsContext = createContext<readonly Conversation[]>(NO_CONVERSATIONS);

export function useSidebarGroupActions(): SidebarGroupActions | null {
  return useContext(SidebarGroupActionsContext);
}

export function groupChangeResult(response: ServerEvent): ConversationGroupChangeResult | null {
  return response.type === "request.result" && response.result.kind === "conversation.group.changed"
    ? response.result
    : null;
}

function movedLabel({ previous, current, snoozed }: ConversationGroupChangeResult): string {
  if (!current) return previous ? `Removed from ${previous.group.name}` : "Removed from group";
  return `Joined ${current.name}${snoozed ? ", snoozed" : ""}`;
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
  const all = snapshot?.conversations;
  const watchers = snapshot?.watchers;
  const conversations = useMemo<readonly Conversation[]>(() => {
    const attached = attachedWatcherIds(watchers);
    return attached.size === 0 ? all ?? NO_CONVERSATIONS : all?.filter(({ id }) => !attached.has(id)) ?? NO_CONVERSATIONS;
  }, [all, watchers]);
  const emit = (event: SidebarGroupEvent): void => {
    for (const listener of listeners) listener(event);
  };
  const send = (command: CommandWithoutId): Promise<ServerEvent> => run(command.type, command, { passive: true });
  const quietly = (work: Promise<unknown>): void => {
    void work.catch(() => undefined);
  };
  const place = (
    conversation: Conversation,
    group: ConversationGroup | null,
    placement?: { beforeConversationId: string | null },
  ): Promise<ServerEvent> => send({
    type: "conversation.group.set",
    payload: {
      conversationId: conversation.id,
      group: group && { id: group.id, name: group.name },
      expectedGroupId: conversation.group?.id ?? null,
      ...(placement ? { beforeConversationId: placement.beforeConversationId } : {}),
    },
  });
  const offerUndo = (response: ServerEvent, moved: readonly Conversation[], started = false): void => {
    const change = groupChangeResult(response);
    const [conversation] = moved;
    if (!change || !conversation) return;
    const { previous, current, snoozed } = change;
    const renamed = previous !== null && previous.group.id === current?.id;
    if ((!previous && !current) || (renamed && previous.group.name === current.name)) return;
    const leavingGroupId = current?.id ?? null;
    const movedIds = new Set(moved.map(({ id }) => id));
    const back = (): Promise<ServerEvent> => send(previous
      ? { type: "conversation.group.restore", payload: { previous, leavingGroupId } }
      : { type: "conversation.group.set", payload: { conversationId: conversation.id, group: null, expectedGroupId: leavingGroupId } });
    emit({
      kind: "changed",
      undo: {
        label: renamed ? "Renamed group" : started ? "Started group" : movedLabel(change),
        subject: renamed || started ? current!.name : `(${conversation.title})`,
        conversation,
        holds: (latest) => latest.some(({ id, archivedAt, group, snoozedUntil }) => (
          movedIds.has(id)
          && archivedAt === null
          && (group?.id ?? null) === leavingGroupId
          && (!renamed || group?.name === current.name)
          && (snoozed?.conversationId !== id || sameInstant(snoozedUntil, snoozed.until))
        )),
        revert: () => quietly(back().then(() => snoozed && send({
          type: "conversation.update",
          payload: { conversationId: conversation.id, snoozedUntil: stillAhead(conversation.snoozedUntil) },
        }))),
      },
    });
  };

  const starting: SidebarGroupActions["starting"] = (groupId, conversationId, work) => {
    emit({ kind: "started", groupId, conversationId });
    void work.catch(() => emit({ kind: "start-failed", groupId }));
  };

  const actions = useStableActions<SidebarGroupActions>({
    set: async (conversation, group, placement) => {
      offerUndo(await place(conversation, group, placement), [conversation]);
    },
    start: (conversation) => {
      const group = { id: crypto.randomUUID(), name: conversationGroupNameFromTitle(conversation.title) };
      starting(group.id, conversation.id, place(conversation, group)
        .then((response) => offerUndo(response, [conversation], true)));
    },
    starting,
    rename: ({ id: groupId }, name) => {
      const members = conversations.filter(({ archivedAt, group }) => archivedAt === null && group?.id === groupId);
      quietly(send({ type: "conversation.group.rename", payload: { groupId, name } })
        .then((response) => offerUndo(response, members)));
    },
    createChat: (project, { id, name }) => {
      createConversation(project, { kind: "defaults" }, { group: { id, name } });
    },
    move: ({ id: conversationId }, offset, among) => {
      quietly(send({
        type: "conversation.group.move",
        payload: { conversationId, offset, amongConversationIds: among.map(({ id }) => id) },
      }));
    },
    chats: () => ({ conversations, runs: snapshot?.runs ?? NO_RUNS }),
    send,
    offerUndo: (undo) => emit({ kind: "changed", undo }),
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
