import { usageLimitsRuntime } from "../usage/runtime";
import { prepareForkSession } from "../runtime/fork-session-service";
import { TurnController } from "../runtime/turns/turn-controller";
import { dispatchSettledTurnOwners } from "../runtime/turns/turn-settled-orchestration";
import { createConversationTitleRuntime } from "../runtime/conversation-title-service";
import { DuoLaunchCoordinator } from "../runtime/duo/duo-launch-coordinator";
import type { ProviderMetadata } from "../provider/metadata";
import { createTurnUsageRefresh, type ProviderUsageRefreshDependencies } from "../runtime/provider-usage-refresh";
import { providerInstallationVerifier } from "../provider/provider-info-refresh";
import { requireRuntimeDirectory as ensureDirectory } from "../runtime-commands";
import { RuntimeRequestError as RequestError } from "../runtime-errors";
import { createWatcherRuntime } from "../runtime/watcher/watcher-runtime";
import { createWatcherTurnPolicy } from "../runtime/watcher/watcher-turn-policy";
import { watcherAwareTurnHooks } from "../runtime/watcher/watcher-turn-hooks";
import { ErpBuildPolicyService } from "../erp/erp-build-policy-service";
import type { TurnInteractionCommandDependencies } from "../runtime/commands/turn-interaction-commands";
import { createQueuedMessageRuntime } from "../runtime/queued-message-runtime";
import { createCachedAccountUsageLimitHold } from "../runtime/queued-message-runtime-helpers";
import { registerRunControlEffectHandlers } from "../runtime/run-control-effect-handlers";
import { createDelegationRuntime } from "../runtime/delegation/delegation-runtime";
import { createScheduledTaskRuntime, type ScheduledTaskRuntime } from "../runtime/scheduled-tasks/scheduled-task-runtime";
import type { ConversationCompactionCommandDependencies } from "../runtime/commands/conversation-compaction-commands";
import { startIdleCompaction } from "../runtime/idle-compaction-scheduler";
import { createAgentThreadRuntime } from "../runtime/agent-thread-runtime";
import { conversationAttachmentReadRoots, retainedMissedRunImageCheck } from "../runtime/attachments/trusted-attachment-resolver";
import type { PrivateGeneratedAttachmentStore } from "../runtime/attachments/private-generated-attachments";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState, RuntimePersistence } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { StorageStage } from "./store";
import type { ServicesStage } from "./workspace-services";
import type { ProviderRuntimeStage } from "./provider-runtime";
import type { SnapshotsStage } from "./snapshots";
import type { RunControllersStage } from "./run-controllers";
import type { MaintenanceStage } from "./provider-maintenance";

export function createTurnRuntime(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    generatedAttachments: PrivateGeneratedAttachmentStore;
    admission: AdmissionStage;
    storage: StorageStage;
    persistence: RuntimePersistence;
    services: ServicesStage;
    providerRuntime: ProviderRuntimeStage;
    snapshots: SnapshotsStage;
    runControllers: RunControllersStage;
    maintenance: MaintenanceStage;
  },
) {
  const { dataDirectory } = stages.startup;
  const {
    runtimeLifetimeAbort, updatePreparation, databaseWrites, trackDatabaseWrite, admitBackgroundWork,
    streamingTrace, commandIncidents, send,
  } = stages.admission;
  const { store } = stages.storage;
  const {
    conversationAttachments: initializedConversationAttachments, orchestrationEffects,
  } = stages.persistence;
  const {
    testOnlyOnTurnSettled, providerTerminalResumes, turnGitArtifacts, compactions, backendProfileController,
  } = stages.services;
  const { providers } = stages.providerRuntime;
  const {
    enableProviders, agentWorkflows, attachmentResolver, runtimeSync, pendingApprovals, pendingInputs,
    agentPlans, broadcast, broadcastConversationShell, broadcastSnapshot, flushSnapshot,
  } = stages.snapshots;
  const { isolatedRuns, workspaceRuns } = stages.runControllers;
  const {
    providerMaintenance, rateLimitChanges, applyProviderMetadata, refreshProviderInfo,
  } = stages.maintenance;
  const { generatedAttachments } = stages;
  let scheduledTasks: ScheduledTaskRuntime | undefined;
  let duoLaunches: DuoLaunchCoordinator | null = null;
  const workspacePath = (projectId: string, conversationId?: string): string => {
    if (!conversationId && store.project(projectId).workspaceKind === "scratch") {
      throw new RequestError("Choose a chat to use its own workspace folder.");
    }
    if (!conversationId) return ensureDirectory(store.projectPath(projectId));
    const conversation = store.conversation(conversationId);
    if (conversation.projectId !== projectId) throw new RequestError("The thread does not belong to this project.");
    return ensureDirectory(store.conversationPath(conversationId));
  };
  const providerUsage: ProviderUsageRefreshDependencies<ProviderMetadata> = {
    enabled: enableProviders,
    signal: runtimeLifetimeAbort.signal,
    isClosed: () => boot.closed,
    cachedState: (providerId) => providers.cachedMetadata(providerId),
    read: (providerId, fields) => providers.metadata(providerId, options.defaultWorkspacePath, { fields, force: true, signal: runtimeLifetimeAbort.signal }),
    apply: applyProviderMetadata,
    broadcastSnapshot,
    isExternalTurn: (turnId) => backendProfileController.isExternalSelection(store.agentTurn(turnId).modelSelection),
    canRun: (providerId) => boot.providerInfo.some(({ id, canRun }) => id === providerId && canRun),
    activeProviderIds: () => new Set((boot.turns?.activeConversationIds() ?? []).flatMap((conversationId) => {
      try { return [store.conversation(conversationId).providerId]; } catch { return []; }
    })),
    track: trackDatabaseWrite,
    clientPresent: () => runtimeSync.connectionCount > 0,
    subscribeClientConnected: (listener) => runtimeSync.onClientConnected(listener),
    subscribeRateLimitsChanged: rateLimitChanges.subscribe,
  };
  boot.providerUsage = providerUsage;
  const conversationTitles = createConversationTitleRuntime({
    store, providers, backendProfileController, broadcastSnapshot, signal: runtimeLifetimeAbort.signal,
    track: admitBackgroundWork,
    redactTitle: (value) => boot.agentThreads?.secrets.output.text(value) ?? value,
  });
  let queuedMessages: ReturnType<typeof createQueuedMessageRuntime> | undefined;
  const watcherPolicy = createWatcherTurnPolicy(store, (input) => boot.agentThreads?.manager.contextOnlyBridgeFor(input));
  const erpBuildPolicies = new ErpBuildPolicyService(store);
  const turns = new TurnController(
    store,
    providers,
    pendingApprovals,
    pendingInputs,
    agentPlans,
    {
      broadcast,
      broadcastSnapshot,
      broadcastConversationShell,
      providerInfo: () => boot.providerInfo,
      reportIncident: commandIncidents.report,
      ...watcherAwareTurnHooks(watcherPolicy, () => boot.agentThreads?.manager),
      erpBuildPolicyForTurn: ({ conversationId }) => erpBuildPolicies.state(conversationId),
      erpBuildCommandRefusal: ({ conversationId, command }) => erpBuildPolicies.refusal(conversationId, command),
      onReadOnlyViolation: (turn, violation) => boot.watchers?.onReadOnlyViolation(turn, violation),
      onPlanHandoff: (turn, text) => boot.watchers?.onPlanHandoff(turn, text),
      applyProviderMetadata: (event) => {
        applyProviderMetadata(event.providerId, providers.cachedMetadata(event.providerId));
      },
      onNativeGoalSynchronized: ({ conversationId, providerSessionId }) => {
        return agentWorkflows.acknowledgeNativeGoalSynchronization(
          conversationId,
          providerSessionId,
        );
      },
      createTurnCheckpoint: (turn, signal) => turnGitArtifacts.createTurnCheckpoint(turn, signal),
      captureGitBefore: async (input) => {
        await turnGitArtifacts.captureBefore(input);
        broadcastSnapshot();
      },
      captureGitArtifacts: (input) => turnGitArtifacts.finalize(input),
      releaseTurnAttachments: ({ attachmentIds }) =>
        options.attachments
          ? Promise.all(attachmentIds.map((attachmentId) =>
              options.attachments!.release(attachmentId))).then(() => undefined)
          : undefined,
      releaseGeneratedAttachments: (paths) => generatedAttachments.release(paths),
      attachmentReadRoots: conversationAttachmentReadRoots(store, initializedConversationAttachments),
      missedRunImageCheck: retainedMissedRunImageCheck(initializedConversationAttachments),
      validateModelSelection: (selection) =>
        backendProfileController.validateSelection(selection),
      refreshProviderMetadata: createTurnUsageRefresh(providerUsage),
      releaseDesktopWindow: (turn) => boot.agentThreads?.manager.releaseDesktopWindow(turn),
      onTurnSettled: (turn, settlement) => dispatchSettledTurnOwners(turn, [
        (settled) => queuedMessages?.onTurnSettled(settled),
        (settled) => conversationTitles.onTurnSettled(settled, settlement),
        (settled) => boot.agentThreads?.manager.onSourceTurnSettled(settled),
        (settled) => boot.delegation?.onTurnSettled(settled),
        (settled) => scheduledTasks?.onTurnSettled(settled),
        (settled) => duoLaunches?.onTurnSettled(settled),
        (settled) => boot.watchers?.onTurnSettled(settled),
        (settled) => testOnlyOnTurnSettled?.(settled),
      ], () => store.createInitialBackup({ quietGraceMs: 1_000 })),
      testOnlyStreamingTrace: streamingTrace,
      secretOutput: () => boot.agentThreads?.secrets.output,
    },
    {
      runtimeGenerationId: options.runtimeGenerationId,
      systemBootId: options.systemBootId,
    },
  );
  boot.turns = turns;
  const delegation = createDelegationRuntime({ store, turns, pendingApprovals, pendingInputs, broadcast, broadcastSnapshot: flushSnapshot, broadcastConversationShell, isCompacting: (id) => compactions.isCompacting(id), queue: () => queuedMessages });
  boot.delegation = delegation;
  const agentThreads = createAgentThreadRuntime({
    store, providers, backendProfileController, workspaceRuns, dataDirectory, agentSecretDirectory: options.agentSecretDirectory, turns, providerTerminalResumes, turnGitArtifacts,
    providerInfo: () => boot.providerInfo, broadcastSnapshot: flushSnapshot,
    broadcastConversationShell, pendingInputs, pendingApprovals, broadcast,
    messageQueue: () => queuedMessages,
    conversationAttachments: initializedConversationAttachments,
    agentBrowser: options.agentBrowser, watcherPolicy, delegation: delegation.service,
    desktop: options.desktop,
    scheduledTasks: () => scheduledTasks?.service,
    backendCredentials: options.backendCredentials, lifetime: runtimeLifetimeAbort.signal,
  });
  boot.agentThreads = agentThreads;
  agentWorkflows.attachNativeGoalRuntime(turns);
  const duoLaunchCoordinator = new DuoLaunchCoordinator(
    store,
    providers,
    backendProfileController,
    turns,
    dataDirectory,
    () => boot.providerInfo,
    { workspaceRuns, runtimeClosed: () => boot.closed, databaseWrites },
  );
  boot.duoLaunchCoordinator = duoLaunchCoordinator;
  duoLaunches = duoLaunchCoordinator;
  const turnInteractionDependencies: TurnInteractionCommandDependencies = {
    store, conversationAttachments: initializedConversationAttachments,
    backendProfileController, turns, isolatedRuns, workspaceRuns,
    pendingApprovals, pendingInputs, dataDirectory, enableProviders,
    attachmentResolver, generatedAttachments,
    prepareDocumentAttachments: options.prepareDocumentAttachments,
    workflows: agentWorkflows, providerTerminalResumes,
    providerInfo: () => boot.providerInfo,
    verifyProviderInstallation: providerInstallationVerifier(providers, refreshProviderInfo),
    prepareForkSession: enableProviders ? (id, signal) => prepareForkSession({ store, providers, turns, providerTerminalResumes, broadcast }, id, AbortSignal.any([signal, runtimeLifetimeAbort.signal])) : undefined,
    broadcast, broadcastSnapshot, send,
  };
  const unregisterRunControlEffects = registerRunControlEffectHandlers({ effects: orchestrationEffects, store, turns });
  let usageRuntime: ReturnType<typeof usageLimitsRuntime> | undefined;
  queuedMessages = createQueuedMessageRuntime(turnInteractionDependencies, {
    signal: runtimeLifetimeAbort.signal, track: admitBackgroundWork,
    onWatcherNoteUndelivered: (note, reason) => boot.watchers?.delivery.noteUndelivered(note, reason),
    cancelStaleWatcherNote: (conversationId, itemId) => boot.watchers?.delivery.cancelIfStale(conversationId, itemId) ?? false,
    cancelStaleChildQuestionWake: (conversationId, itemId, wake) => delegation?.cancelStaleChildQuestionWake(conversationId, itemId, wake) ?? false,
    cancelStaleScheduledTask: (conversationId, itemId, scheduledTask) => scheduledTasks?.service.cancelIfStale(conversationId, itemId, scheduledTask) ?? false,
    onScheduledDispatched: (runId, turnId) => scheduledTasks?.service.bindRunTurn(runId, turnId),
    onScheduledCancelled: (runId, reason) => scheduledTasks?.service.onRunQueueCancelled(runId, reason, { alreadySettledInStore: true }),
    compacting: (conversationId) => compactions.isCompacting(conversationId), delegated: () => delegation?.queueHooks,
    usageLimitHold: createCachedAccountUsageLimitHold(store, (providerId, model, cwd) => usageRuntime?.service.cachedNativeAccount(providerId, model, cwd) ?? null),
  });
  compactions.onSettled((conversationId) => queuedMessages?.onCompactionSettled(conversationId));
  const recordWorktreeCreation = store.conversationWorktrees.recordCreation.bind(store.conversationWorktrees);
  store.conversationWorktrees.recordCreation = (conversationId, plannedPath, plannedBranch, identity) => {
    recordWorktreeCreation(conversationId, plannedPath, plannedBranch, identity);
    queuedMessages?.onWorktreeSetupRetried(conversationId);
  };
  scheduledTasks = createScheduledTaskRuntime({
    store, creation: () => agentThreads?.creation, messageQueue: () => queuedMessages,
    providerInfo: () => boot.providerInfo,
    broadcast, broadcastSnapshot: flushSnapshot, broadcastConversationShell,
    enableProviders, isUpdateHeld: () => updatePreparation.isAdmissionClosed(),
  });
  store.orchestration.queue.onCancel((item, reason) => {
    if (item.attribution && "scheduledTask" in item.attribution) {
      scheduledTasks?.service.onRunQueueCancelled(
        item.attribution.scheduledTask.runId,
        `The queued scheduled prompt was cancelled (${reason}).`,
        { alreadySettledInStore: true },
      );
    }
  });
  void queuedMessages.start(async () => { await delegation?.recover(); scheduledTasks?.start(); });
  const compactionDependencies: ConversationCompactionCommandDependencies = { store, providers, backendProfileController, turns, isolatedRuns, providerTerminalResumes, enableProviders, lifetimeSignal: runtimeLifetimeAbort.signal, compactions, instructions: turns, interaction: turnInteractionDependencies, settings: () => store.settings(), refreshProviderAccount: (providerId) => refreshProviderInfo(providerId), providerInfo: () => boot.providerInfo, broadcast, broadcastConversationShell, send }; startIdleCompaction(compactionDependencies, { signal: runtimeLifetimeAbort.signal, track: admitBackgroundWork });
  const watchers = createWatcherRuntime({ store, turns, providers, backendProfileController, providerInfo: () => boot.providerInfo, policy: watcherPolicy, signal: runtimeLifetimeAbort.signal,
    interaction: turnInteractionDependencies, queuedMessages, broadcast, broadcastSnapshot: flushSnapshot, broadcastConversationShell, send,
    turnDiff: (turnId) => turnGitArtifacts.settledTurnDiff(turnId), databaseWrites });
  boot.watchers = watchers;
  usageRuntime = usageLimitsRuntime(store, providers, backendProfileController, () => boot.providerInfo, options.defaultWorkspacePath, runtimeLifetimeAbort.signal, enableProviders, options.backendCredentials, send, {
    dependencies: turnInteractionDependencies, track: admitBackgroundWork, providerMaintenance, updatePreparation,
  }, (providerId) => { applyProviderMetadata(providerId, providers.cachedMetadata(providerId)); flushSnapshot(); });
  return {
    turns, agentThreads, delegation, scheduledTasks, watchers, workspacePath, providerUsage, queuedMessages,
    watcherPolicy, erpBuildPolicies, duoLaunchCoordinator, turnInteractionDependencies,
    unregisterRunControlEffects, usageRuntime, compactionDependencies,
  };
}

export type TurnRuntimeStage = ReturnType<typeof createTurnRuntime>;
