import type { AppSnapshot, Conversation, Project } from "@shared/contracts";

import type { CommandRunner } from "../lib/runtimeCommands";
import { openLineageAware } from "../utils/openLineageAware";
import { focusWorkspacePreviewAddress } from "../utils/workspacePreviewFocus";
import { useActivityActions, type PreviewWorkspaceRun } from "./useActivityActions";
import type { useConversationPaneLayout } from "./useConversationPaneLayout";
import { useStableActions, useStableController } from "./useStableController";

const focusPrimaryPreview = (): void => focusWorkspacePreviewAddress("primary");

export function usePrimaryActivityActions({
  snapshot,
  project,
  conversation,
  layout,
  run,
  navigatePreview,
  selectProject,
  selectConversation,
  showWorkspace,
  setActionError,
}: {
  snapshot: AppSnapshot | null;
  project: Project | null;
  conversation: Conversation | null;
  layout: Pick<ReturnType<typeof useConversationPaneLayout>, "openTerminal" | "setActiveTool">;
  run: CommandRunner;
  navigatePreview: (url: string, onSettled?: () => void) => void;
  selectProject: (project: Project) => void;
  selectConversation: (conversation: Conversation) => void;
  showWorkspace: () => void;
  setActionError: (message: string | null) => void;
}) {
  const { activateContext } = useStableActions({
    activateContext: (activity: PreviewWorkspaceRun, tool: "preview"): boolean => {
      const targetProject = snapshot?.projects.find(({ id }) => id === activity.projectId);
      const targetConversation = activity.conversationId === null
        ? null
        : snapshot?.conversations.find(({ id, projectId }) =>
            id === activity.conversationId && projectId === activity.projectId) ?? null;
      if (!targetProject || (activity.conversationId && !targetConversation)) {
        return false;
      }
      if (targetConversation) {
        if (!openLineageAware(targetConversation, snapshot, selectConversation)) return false;
      } else selectProject(targetProject);
      showWorkspace();
      layout.setActiveTool(tool);
      return true;
    },
  });
  return useStableController(useActivityActions({
    project,
    conversationId: conversation?.id ?? null,
    run,
    openTerminal: layout.openTerminal,
    setActionError,
    activateContext,
    navigatePreview,
    focusPreview: focusPrimaryPreview,
  }));
}
