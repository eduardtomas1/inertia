import type { Project } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";

import type { SidebarGroupActions } from "../components/sidebar/SidebarProps";
import type { NewConversationLocation } from "../lib/newConversation";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { useStableActions } from "./useStableController";

interface GroupCommandActions {
  run: (key: string, command: CommandWithoutId, options?: { passive?: boolean }) => Promise<unknown>;
  createConversation: (
    project?: Project | null,
    location?: NewConversationLocation,
    options?: { group?: ConversationGroup },
  ) => void;
}

export function useSidebarGroupActions(actions: GroupCommandActions): SidebarGroupActions {
  return useStableActions<SidebarGroupActions>({
    set: (conversation, group, placement) => actions.run("conversation.group.set", {
      type: "conversation.group.set",
      payload: {
        conversationId: conversation.id,
        group,
        expectedGroupId: conversation.group?.id ?? null,
        ...(placement ? { beforeConversationId: placement.beforeConversationId } : {}),
      },
    }, { passive: true }).then(() => undefined),
    rename: (group, name) => {
      void actions.run("conversation.group.rename", {
        type: "conversation.group.rename",
        payload: { groupId: group.id, name },
      }, { passive: true }).catch(() => undefined);
    },
    dissolve: (group) => {
      void actions.run("conversation.group.dissolve", {
        type: "conversation.group.dissolve",
        payload: { groupId: group.id },
      }, { passive: true }).catch(() => undefined);
    },
    createChat: (project, group) => {
      actions.createConversation(project, { kind: "defaults" }, { group });
    },
  });
}
