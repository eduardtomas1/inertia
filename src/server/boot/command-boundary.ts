import WebSocket from "ws";
import { publicRuntimeError as publicError } from "../runtime-errors";
import type { RuntimeClientAuthority } from "../runtime/runtime-client-authority";
import { createRuntimeCommandExecutor } from "../runtime/commands/command-router";
import { createRuntimeCommandHandlers } from "../runtime/commands/runtime-command-handlers";
import { runtimeSafetyAllowsCommand } from "../runtime/commands/runtime-safety";
import { PullRequestFollows } from "../runtime/pull-request-follows";
import { attachRuntimeWebSocketBoundary } from "../runtime/websocket-boundary";
import { DATABASE_VACUUM_REFUSAL } from "../runtime/database-write-gate";
import { runtimeSafetyError } from "../runtime-startup-recovery";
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
import type { TurnRuntimeStage } from "./turn-runtime";

export function createCommandBoundary(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    admission: AdmissionStage;
    storage: StorageStage;
    persistence: RuntimePersistence;
    services: ServicesStage;
    providerRuntime: ProviderRuntimeStage;
    snapshots: SnapshotsStage;
    runControllers: RunControllersStage;
    maintenance: MaintenanceStage;
    turnRuntime: TurnRuntimeStage;
  },
) {
  const { dataDirectory, runtimeSafetyLock } = stages.startup;
  const {
    databasePath, runtimeLifetimeAbort, postReady, recoveryImportAdmission, updatePreparation,
    trackRuntimeOperation, commandIncidents, send,
  } = stages.admission;
  const { store } = stages.storage;
  const { conversationAttachments: initializedConversationAttachments } = stages.persistence;
  const {
    testOnlyBeforeRuntimeCommand, secureFiles, secureFileAuthorities, privateConnectTranscriptCache,
    providerTerminalResumes, turnGitArtifacts, terminals, backendProfileController,
  } = stages.services;
  const { providers } = stages.providerRuntime;
  const {
    enableProviders, agentWorkflows, runtimeSync, pendingApprovals, pendingInputs, deletedConversationIds,
    rememberDeletedConversation, agentPlans, websocketPath, runtimeCommandDrainWaiters, server,
    canStopWorkspaceRun, currentSnapshot, detachedChatRuntimeSecurity, broadcast, broadcastSnapshot,
    flushSnapshot,
  } = stages.snapshots;
  const { isolatedRuns, workspaceRuns } = stages.runControllers;
  const { providerMaintenance, refreshProviderInfo } = stages.maintenance;
  const {
    turns, agentThreads, delegation, scheduledTasks, watchers, workspacePath, providerUsage, queuedMessages,
    erpBuildPolicies, duoLaunchCoordinator, turnInteractionDependencies, usageRuntime,
    compactionDependencies,
  } = stages.turnRuntime;
  const pullRequestFollows = new PullRequestFollows({
    repository: store.pullRequestFollows, cwd: dataDirectory, signal: runtimeLifetimeAbort.signal,
    track: trackRuntimeOperation, publish: stages.snapshots.broadcastConversationShell,
    databaseAvailable: () => !recoveryImportAdmission.isActive() && !store.isDatabaseVacuuming(),
    cleanupFailed: options.onOwnedProcessCleanupUnconfirmed,
  });
  if (!runtimeSafetyLock) void postReady.passiveStarted.then(() => pullRequestFollows.start());
  const executeCommand = createRuntimeCommandExecutor({
    handlers: createRuntimeCommandHandlers({
      pullRequestFollows,
      store,
      erpBuildPolicies,
      providers,
      turns,
      enableProviders,
      lifetimeSignal: runtimeLifetimeAbort.signal,
      dataDirectory,
      databasePath,
      defaultWorkspacePath: options.defaultWorkspacePath,
      issueEvidence: options.issueEvidence,
      reviewSummaryTimeoutMs: options.reviewSummaryTimeoutMs,
      send,
      broadcast,
      broadcastSnapshot,
      flushSnapshot,
      currentSnapshot,
      providerInfo: () => boot.providerInfo,
      trackRuntimeOperation,
      reportIncident: commandIncidents.report,
      backendProfileController,
      providerTerminalResumes,
      providerMaintenance,
      terminals,
      refreshProviderInfo,
      providerUsage,
      runtimeSync,
      canStopWorkspaceRun,
      passiveWorkStarted: postReady.passiveStarted,
      conversationAttachments: initializedConversationAttachments,
      workspaceRuns,
      isolatedRuns,
      deletedConversationIds,
      rememberDeletedConversation,
      privateConnectTranscriptCache,
      compactionDependencies,
      turnGitArtifacts,
      secureFiles,
      secureFileAuthorities,
      workspacePath,
      duoLaunches: duoLaunchCoordinator,
      visibleDuoLaunchIds: detachedChatRuntimeSecurity.visibleDuoLaunchIds,
      watchers,
      agentThreads,
      agentWorkflows,
      delegation,
      scheduledTasks: scheduledTasks.service,
      queuedMessages,
      usageHandlers: usageRuntime.handlers,
      turnInteraction: turnInteractionDependencies,
    }),
    send,
    broadcastSnapshot: flushSnapshot,
    publicError,
    onFailure: commandIncidents.noteFailure,
  });
  const dispatchCommand = async (socket: WebSocket, command: Parameters<typeof executeCommand>[1], authority: RuntimeClientAuthority): Promise<void> => {
    if (boot.closed) {
      send(socket, {
        type: "request.error",
        requestId: command.requestId,
        message: "The runtime is shutting down.",
      });
      return;
    }
    if (recoveryImportAdmission.isActive()) {
      send(socket, {
        type: "request.error",
        requestId: command.requestId,
        message: "Database recovery is in progress. Try again after it finishes.",
      });
      return;
    }
    if (store.isDatabaseVacuuming() && command.type !== "database.storage.get") {
      return send(socket, { type: "request.error", requestId: command.requestId, message: DATABASE_VACUUM_REFUSAL });
    }
    const detachedAuthorizationError = detachedChatRuntimeSecurity.authorizationError(authority, command);
    if (detachedAuthorizationError) { send(socket, detachedAuthorizationError); return; }
    if (updatePreparation.isAdmissionClosed()) {
      send(socket, {
        type: "request.error",
        requestId: command.requestId,
        message: "The runtime is preparing for an application update.",
      });
      return;
    }
    if (runtimeSafetyLock && !runtimeSafetyAllowsCommand(command.type)) {
      send(socket, {
        type: "request.error",
        requestId: command.requestId,
        message: runtimeSafetyError("Changes are unavailable in recovery safety mode."),
      });
      return;
    }
    const isStorageCommand = command.type === "database.storage.get" || command.type === "database.storage.compact";
    boot.activeRuntimeCommands += 1;
    if (!isStorageCommand) boot.activeNonStorageCommands += 1;
    try {
      await trackRuntimeOperation(async () => {
        await testOnlyBeforeRuntimeCommand?.();
        if (boot.closed || updatePreparation.isAdmissionClosed()) {
          send(socket, {
            type: "request.error",
            requestId: command.requestId,
            message: boot.closed
              ? "The runtime is shutting down."
              : "The runtime is preparing for an application update.",
          });
          return;
        }
        await executeCommand(socket, command, authority);
        if (command.type === "conversation.archive" || command.type === "conversation.delete"
          || command.type === "project.remove" || command.type === "worktree.remove" || command.type === "worktree.prune") {
          pullRequestFollows.reschedule();
        }
      });
    } finally {
      boot.activeRuntimeCommands -= 1;
      if (!isStorageCommand) boot.activeNonStorageCommands -= 1;
      if (boot.activeRuntimeCommands === 0) {
        for (const resolveDrain of runtimeCommandDrainWaiters) resolveDrain();
        runtimeCommandDrainWaiters.clear();
      }
    }
  };
  const webSocketBoundary = attachRuntimeWebSocketBoundary({
    server,
    websocketPath,
    runtimeSync,
    terminals,
    isolatedRuns,
    dispatchCommand: (socket, command, authority) => commandIncidents.run(command, () => dispatchCommand(socket, command, authority)),
    consumeDetachedCapability: (url) => detachedChatRuntimeSecurity.consumeCapability(url),
    beforeFreshSnapshot: () => turns.flushActiveStreamsForHydration(),
    currentSnapshot,
    approvals: () => pendingApprovals.values(),
    inputs: () => pendingInputs.values(),
    secretRequests: () => agentThreads.secrets.pendingMessages(),
    plans: () => agentPlans.values(),
    onConnect: () => postReady.clientConnected(),
    onDisconnect: (socket) => secureFileAuthorities.clearOwner(socket),
  });

  server.on("error", () => { /* startRuntime surfaces listen errors; later socket errors are isolated. */ });
  return { webSocketBoundary };
}

export type CommandBoundaryStage = ReturnType<typeof createCommandBoundary>;
