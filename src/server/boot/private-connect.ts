import { PrivateConnectRuntimeGateway } from "../private-connect/runtime-gateway";
import { privateConnectStoreReads } from "../private-connect/store-detail";
import { assertPrivateConnectPromptRunnable, queuePrivateConnectPrompt } from "../private-connect/prompt-admission";
import { createPrivateConnectInputResponder } from "../private-connect/input-response-admission";
import { privateConnectPromptSafetyForHarness } from "../../shared/private-connect/prompt-safety";
import { runtimeSafetyError } from "../runtime-startup-recovery";
import type { RuntimeBootState } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { StorageStage } from "./store";
import type { ServicesStage } from "./workspace-services";
import type { SnapshotsStage } from "./snapshots";
import type { RunControllersStage } from "./run-controllers";
import type { TurnRuntimeStage } from "./turn-runtime";

export function createPrivateConnectBoundary(
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    admission: AdmissionStage;
    storage: StorageStage;
    services: ServicesStage;
    snapshots: SnapshotsStage;
    runControllers: RunControllersStage;
    turnRuntime: TurnRuntimeStage;
  },
) {
  const { runtimeSafetyLock } = stages.startup;
  const { recoveryImportAdmission, updatePreparation } = stages.admission;
  const { store } = stages.storage;
  const {
    privateConnectTranscriptCache, providerTerminalResumes, compactions, backendProfileController,
  } = stages.services;
  const { enableProviders, pendingInputs, currentSnapshot, broadcast, broadcastSnapshot } = stages.snapshots;
  const { isolatedRuns } = stages.runControllers;
  const { turns, scheduledTasks, watchers, queuedMessages, watcherPolicy } = stages.turnRuntime;
  const privateConnectAdmission = { updatePreparing: () => updatePreparation.isAdmissionClosed(), safetyLocked: () => Boolean(runtimeSafetyLock), safetyError: runtimeSafetyError,
    recoveryActive: () => recoveryImportAdmission.isActive(), databaseVacuuming: () => store.isDatabaseVacuuming() };
  const privateConnectGateway = new PrivateConnectRuntimeGateway({
    shell: currentSnapshot,
    ...privateConnectStoreReads(store),
    store,
    isConversationActive: (conversationId) =>
      turns.isActive(conversationId) || isolatedRuns.has(conversationId),
    preparePrompt: (conversation) => assertPrivateConnectPromptRunnable({
      enableProviders,
      providerInfo: () => boot.providerInfo,
      backends: backendProfileController,
    }, conversation),
    transcriptCache: privateConnectTranscriptCache,
    privateConnectPromptSafety: (conversation) =>
      privateConnectPromptSafetyForHarness(conversation.modelSelection.harnessId, { watcher: watcherPolicy.privateConnectWatcher(conversation) }),
    watcherParent: (conversationId) => watchers?.watcherParent(conversationId) ?? null,
    queuePrompt: (conversationId, content, deviceId, deliveryId) => queuePrivateConnectPrompt({
      store,
      authority: providerTerminalResumes,
      turns,
      isolatedRuns,
      compacting: (compactingConversationId) => compactions.isCompacting(compactingConversationId),
      onQueued: (queuedConversationId) => {
        broadcast({
          type: "conversation.queue.changed",
          conversationId: queuedConversationId,
          revision: store.orchestration.queue.revision(queuedConversationId),
        });
        broadcast({
          type: "conversation.detail.invalidated",
          conversationId: queuedConversationId,
        });
        broadcastSnapshot();
      },
    }, conversationId, content, deviceId, { deliveryId }),
    queueHandlers: {
      send: (conversationId, itemId, _deviceId, requestId) => queuedMessages?.sendNow(conversationId, itemId, requestId, { textOnly: true }),
      resume: async (conversationId, _deviceId, requestId) => { await queuedMessages?.resume(conversationId, requestId); },
    },
    scheduledTasks: scheduledTasks.privateConnectHandlers,
    onQueueMutated: (conversationId) => {
      broadcast({
        type: "conversation.queue.changed",
        conversationId,
        revision: store.orchestration.queue.revision(conversationId),
      });
      broadcast({ type: "conversation.detail.invalidated", conversationId });
      broadcastSnapshot();
    },
    respondToInput: createPrivateConnectInputResponder(pendingInputs, turns),
    stopRun: (conversationId, runId) => {
      const run = store.findWorkspaceRun(runId);
      if (!run || run.conversationId !== conversationId) return { stopped: false, alreadyStopped: false };
      if (run.status !== "running" && run.status !== "waiting") return { stopped: false, alreadyStopped: true };
      const stopped = isolatedRuns.stopConversation(conversationId) || turns.cancel(conversationId);
      return { stopped, alreadyStopped: false };
    },
    inputs: () => pendingInputs.values(),
  });
  return { privateConnectAdmission, privateConnectGateway };
}

export type PrivateConnectStage = ReturnType<typeof createPrivateConnectBoundary>;
