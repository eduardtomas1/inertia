import type { Conversation, WorkspaceRun } from "@shared/contracts";
import { isListedConversation } from "@shared/conversation-listing";
import { threadSnoozePresets } from "@shared/thread-organization";

import { conversationGroupMembers, conversationGroupPlan } from "../../utils/conversationGroupPlan";
import type { PaletteWorkspaceCommand } from "../../utils/paletteWorkspaceCommands";
import { requestInSidebar } from "../../utils/sidebarRequests";
import { conversationGroupMenu } from "./conversationGroupMenu";
import type { SidebarGroupActions } from "./SidebarGroupActions";
import { wholeGroupActions } from "./wholeGroupActions";

const BASE = {
  group: "Chat group" as const,
  icon: { kind: "group" as const },
  keywords: "group organize sidebar chats",
};

export function groupPaletteCommands(
  actions: SidebarGroupActions,
  conversations: readonly Conversation[],
  runs: readonly WorkspaceRun[],
  conversation: Conversation,
  now: number,
): PaletteWorkspaceCommand[] {
  if (
    conversation.archivedAt !== null
    || !isListedConversation(conversation)
    || !conversations.some(({ id }) => id === conversation.id)
  ) return [];
  const menu = conversationGroupMenu({ actions, conversations, runs, conversation, now });
  const group = conversation.group;
  const commands: PaletteWorkspaceCommand[] = [
    ...menu.groups.map((choice): PaletteWorkspaceCommand => ({
      ...BASE,
      id: `group:join:${choice.id}`,
      label: `${group ? "Move to group" : "Add to group"}: ${choice.name}`,
      ...(choice.snoozed ? { detail: "This group is snoozed, so the chat is snoozed with it." } : {}),
      run: () => menu.onJoin(choice),
    })),
    { ...BASE, id: "group:new", label: "New group from this chat", run: menu.onNew },
  ];
  if (!group) return commands;
  const whole = wholeGroupActions(actions, group);
  const plan = conversationGroupPlan(conversationGroupMembers(conversations, group.id), runs, now);
  const detail = `${group.name}, ${plan.members.length} ${plan.members.length === 1 ? "chat" : "chats"}`;
  const reorder = (id: string, label: string, run: (() => void) | undefined, edge: string): PaletteWorkspaceCommand => ({
    ...BASE,
    id,
    label,
    ...(run ? {} : { disabledReason: edge }),
    run: run ?? (() => undefined),
  });
  commands.push(
    { ...BASE, id: "group:leave", label: "Remove from group", detail: group.name, run: menu.onLeave },
    reorder("group:up", "Move up in group", menu.onMoveUp, "This chat is already first in its group."),
    reorder("group:down", "Move down in group", menu.onMoveDown, "This chat is already last in its group."),
    {
      ...BASE,
      id: "group:pin",
      label: plan.pin.pinned ? "Pin group" : "Unpin group",
      detail,
      run: () => whole.pin(plan.pin.pinned),
    },
  );
  if (plan.open) {
    commands.push({
      ...BASE,
      id: "group:settle",
      label: "Settle group",
      detail,
      ...(plan.settle.length === 0 ? { disabledReason: "Every open chat in the group is working or waiting for you." } : {}),
      run: whole.settle,
    });
  }
  if (plan.reopen.length > 0) {
    commands.push({ ...BASE, id: "group:reopen", label: "Reopen group", detail, run: whole.reopen });
  }
  commands.push(
    {
      ...BASE,
      id: "group:rename",
      label: "Rename group",
      detail,
      run: () => requestInSidebar({ kind: "rename-group", conversationId: conversation.id, currentGroupId: group.id }),
    },
    { ...BASE, id: "group:ungroup", label: "Ungroup chats", detail, run: whole.ungroup },
  );
  if (plan.unsnooze.length > 0) {
    commands.push({ ...BASE, id: "group:wake", label: "Wake group", detail, keywords: `${BASE.keywords} unsnooze`, run: whole.wake });
  }
  if (plan.snooze.length > 0) {
    commands.push(...threadSnoozePresets(new Date(now)).map(({ id, label }): PaletteWorkspaceCommand => ({
      ...BASE,
      id: `group:snooze:${id}`,
      label: `Snooze group: ${label}`,
      detail,
      run: () => whole.snooze(id),
    })));
  }
  return commands;
}
