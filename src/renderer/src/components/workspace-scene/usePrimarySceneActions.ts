import type { AppSnapshot, Conversation, SubagentTrace, UsageDisplayMode } from "@shared/contracts";

import type { AppView } from "../../appView";
import type { useAgentWorkflows } from "../../hooks/useAgentWorkflows";
import type { useConversationProjection } from "../../hooks/useConversationProjection";
import { useStableActions } from "../../hooks/useStableController";
import type { useWorkspaceTools } from "../../hooks/useWorkspaceTools";
import type { CommandRunner } from "../../lib/runtimeCommands";
import { activeChatCompactAndSend } from "../../utils/activeChatCompactAndSend";
import { openLineageAware } from "../../utils/openLineageAware";
import { requestSubagentFollowUp, SUBAGENT_FOLLOW_UP_UNAVAILABLE } from "../../utils/subagentFollowUp";
import type { WorkspaceSceneActions } from "./createWorkspaceSceneModel";
import { createWorkspaceTurnActions } from "./createWorkspaceTurnActions";
import type { PaneActions } from "./paneActions";

type ComposerActions = Pick<
  WorkspaceSceneActions,
  "sendMessage" | "selectGlobalChatProject" | "updateConversation" | "runConversationContextCommand"
>;

export function usePrimarySceneActions({
  pane,
  composer,
  run,
  snapshot,
  projection: { conversation, turns },
  workflows,
  workspaceTools,
  confirmDestructiveActions,
  selectConversation,
  setView,
  setActionError,
}: {
  pane: PaneActions;
  composer: ComposerActions;
  run: CommandRunner;
  snapshot: AppSnapshot | null;
  projection: Pick<ReturnType<typeof useConversationProjection>, "conversation" | "turns">;
  workflows: ReturnType<typeof useAgentWorkflows>;
  workspaceTools: ReturnType<typeof useWorkspaceTools>;
  confirmDestructiveActions: boolean;
  selectConversation: (conversation: Conversation) => void;
  setView: (view: AppView) => void;
  setActionError: (message: string) => void;
}) {
  return useStableActions({
    ...pane,
    ...composer,
    ...createWorkspaceTurnActions({
      conversation,
      confirmDestructiveActions,
      run,
      loadGit: workspaceTools.loadGit,
      openTurnDiff: workspaceTools.openTurnDiff,
      compareTurnArtifacts: workspaceTools.compareTurnArtifacts,
    }),
    run,
    compactConversation: async (instruction?: string) => {
      if (!conversation) {
        throw new Error("This chat is not ready to compact.");
      }
      return await pane.compactConversation(conversation.id, instruction);
    },
    compactAndSendMessage: activeChatCompactAndSend(conversation?.id ?? null, pane.compactAndSendToConversation),
    listSkills: workflows.listSkills,
    listProviderCommands: workflows.listProviderCommands,
    previewProviderCommands: workflows.previewProviderCommands,
    setGoal: workflows.setGoal,
    clearGoal: workflows.clearGoal,
    setUsageDisplayMode: (usageDisplayMode: UsageDisplayMode) => {
      void pane.updateSettings({ usageDisplayMode }).catch(() => undefined);
    },
    clearPromptContext: () => workspaceTools.setPendingDiffContext(null),
    openConversation: (conversationId: string) => {
      const target = snapshot?.conversations.find(({ id }) => id === conversationId);
      if (!target || target.archivedAt !== null) return false;
      if (!openLineageAware(target, snapshot, selectConversation)) return false;
      setView("workspace");
      return true;
    },
    followUpSubagent: (trace: SubagentTrace) => {
      if (conversation && requestSubagentFollowUp(conversation.id, trace, turns) === "unavailable") {
        setActionError(SUBAGENT_FOLLOW_UP_UNAVAILABLE);
      }
    },
  });
}
