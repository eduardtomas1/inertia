import type { AppSettingsUpdate, ProviderId } from "@shared/contracts";

import type { AppRuntimeActions } from "../../hooks/useAppRuntimeActions";
import type { SettingsMode } from "../../hooks/useSettingsMode";
import type { SplitWorkspaceActions } from "../../hooks/useSplitWorkspaceScene";
import type { SettingsTarget } from "../../lib/settingsTarget";
import { agentReplyActions } from "./agentReplyActions";

export type PaneActions = SplitWorkspaceActions & Required<Pick<SplitWorkspaceActions, "compactAndSendToConversation">>;

export function createPaneActions(
  runtime: AppRuntimeActions,
  { openSettings, openProviderSetup, openBackendSetup }: SettingsMode,
  owned: Pick<SplitWorkspaceActions, "importProject" | "createConversation" | "connectProvider">,
): PaneActions {
  const { run } = runtime;
  const updateSettings = async (payload: AppSettingsUpdate): Promise<void> => {
    await run("settings.update", { type: "settings.update", payload });
  };
  return {
    ...owned,
    ...agentReplyActions(run),
    updateSettings,
    chooseCodexBinary: async () => {
      const path = await window.inertia.selectCodexExecutable();
      if (path) await updateSettings({ codexBinaryPath: path });
    },
    refreshProvider: (providerId?: ProviderId) => {
      void run("provider.refresh", {
        type: "provider.refresh",
        payload: providerId ? { providerId } : {},
      }).catch(() => undefined);
    },
    openProviderSetup,
    openBackendSetup,
    openSettings: (target?: SettingsTarget) => openSettings(target),
    refreshUsage: runtime.refreshUsage,
    openProjectPath: runtime.openProjectPath,
    sendMessageToConversation: runtime.sendMessageToConversation,
    compactConversation: runtime.compactConversation,
    compactAndSendToConversation: runtime.compactAndSendToConversation,
    runQueueCommand: runtime.runQueueCommand,
    runLimitResetCommand: runtime.runLimitResetCommand,
    loadBackgroundTasks: runtime.loadBackgroundTasks,
    updateConversationById: runtime.updateConversationById,
  };
}
