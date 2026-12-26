import { createContext, useContext, type ReactNode } from "react";
import type { Conversation, Project } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";

import { useStableActions } from "../../hooks/useStableController";
import type { NewConversationLocation } from "../../lib/newConversation";
import type { CommandWithoutId } from "../../lib/runtimeCommands";

export interface SidebarGroupActions {
  set: (
    conversation: Conversation,
    group: ConversationGroup | null,
    placement?: { beforeConversationId: string | null },
  ) => Promise<void>;
  rename: (group: ConversationGroup, name: string) => void;
  dissolve: (group: ConversationGroup) => void;
  createChat: (project: Project, group: ConversationGroup) => void;
}

export const SidebarGroupActionsContext = createContext<SidebarGroupActions | null>(null);

export function useSidebarGroupActions(): SidebarGroupActions | null {
  return useContext(SidebarGroupActionsContext);
}

export function SidebarGroupActionsProvider({
  run,
  createConversation,
  children,
}: {
  run: (key: string, command: CommandWithoutId, options?: { passive?: boolean }) => Promise<unknown>;
  createConversation: (
    project?: Project | null,
    location?: NewConversationLocation,
    options?: { group?: ConversationGroup },
  ) => void;
  children: ReactNode;
}): React.JSX.Element {
  const actions = useStableActions<SidebarGroupActions>({
    set: (conversation, group, placement) => run("conversation.group.set", {
      type: "conversation.group.set",
      payload: {
        conversationId: conversation.id,
        group,
        expectedGroupId: conversation.group?.id ?? null,
        ...(placement ? { beforeConversationId: placement.beforeConversationId } : {}),
      },
    }, { passive: true }).then(() => undefined),
    rename: (group, name) => {
      void run("conversation.group.rename", {
        type: "conversation.group.rename",
        payload: { groupId: group.id, name },
      }, { passive: true }).catch(() => undefined);
    },
    dissolve: (group) => {
      void run("conversation.group.dissolve", {
        type: "conversation.group.dissolve",
        payload: { groupId: group.id },
      }, { passive: true }).catch(() => undefined);
    },
    createChat: (project, group) => {
      createConversation(project, { kind: "defaults" }, { group });
    },
  });
  return <SidebarGroupActionsContext.Provider value={actions}>{children}</SidebarGroupActionsContext.Provider>;
}
