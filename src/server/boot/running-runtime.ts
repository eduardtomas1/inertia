import { resolveAuthoritativeProjectPath, resolveEditorContext } from "../project-path";
import { runRuntimeShutdownPhases, RuntimeShutdownDeadlineError, settleAllOrThrow } from "../runtime-shutdown";
import { createTestShutdownTrace } from "../runtime/test-shutdown-trace";
import { ScratchWorkspace } from "../runtime/scratch-workspace";
import { isWithinScratchRoot, SCRATCH_RECOVERY_TARGET_REFUSAL } from "../scratch-root";
import { writeDatabaseRecoveryExportFile } from "../persistence/database-export-file";
import { reconcileRecoveryAttachmentStaging } from "../persistence/database-recovery-bundle";
import { runRecoveryImportWorker } from "../persistence/database-recovery-import-worker-client";
import { runPackagedImageRetentionSmoke } from "../runtime/attachments/package-smoke-image";
import { privateConnectRefusal } from "../runtime/private-connect-admission";
import { gitScanCoordinator } from "../git/scan-coordinator";
import { gitInspectionLifecycle } from "../git/inspection-lifecycle";
import { recordSystemSuspendInterval } from "../runtime/system-suspend-coordinator";
import { runtimeSafetyError } from "../runtime-startup-recovery";
import type { RunningRuntime, RuntimeOptions } from "../runtime-types";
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
import type { CommandBoundaryStage } from "./command-boundary";
import type { PrivateConnectStage } from "./private-connect";

export function createRunningRuntime(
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
    commandBoundary: CommandBoundaryStage;
    websocketUrl: string;
    privateConnect: PrivateConnectStage;
  },
): RunningRuntime {
  const { mascotStatus, dataDirectory, runtimeSafetyLock } = stages.startup;
  const {
    databasePath, runtimeLifetimeAbort, postReady, recoveryImportAdmission, updatePreparation,
    trackNonStorageOperation, assertDatabaseReadable, databaseWrites,
  } = stages.admission;
  const { store } = stages.storage;
  const {
    conversationAttachments: initializedConversationAttachments, orchestrationEffects,
  } = stages.persistence;
  const {
    recoveryImportFault, secureFileAuthorities, projectIdentities, projectIdentityAuthority,
    turnGitArtifacts, terminals,
  } = stages.services;
  const { providers } = stages.providerRuntime;
  const {
    runtimeSync, runtimeCommandDrainWaiters, server, currentSnapshot, broadcast, snapshotBroadcasts,
    broadcastSnapshot,
  } = stages.snapshots;
  const { isolatedRuns } = stages.runControllers;
  const { providerMaintenance, refreshProviderInfo } = stages.maintenance;
  const {
    turns, agentThreads, delegation, scheduledTasks, watchers, queuedMessages, unregisterRunControlEffects,
  } = stages.turnRuntime;
  const { webSocketBoundary } = stages.commandBoundary;
  const { privateConnectAdmission, privateConnectGateway } = stages.privateConnect;
  const { websocketUrl } = stages;
  let closing: Promise<void> | null = null;
  currentSnapshot();
  return {
    runPackageSmokeImage: (inputPath, resultPath, signal) =>
      runPackagedImageRetentionSmoke(
        inputPath,
        resultPath,
        initializedConversationAttachments,
        signal,
      ),
    startPostReadyWork: () => postReady.start(),
    startPostReadyWorkAfterFirstClient: () => postReady.startAfterFirstClient(),
    websocketUrl,
    focusMascotChat: (conversationId, request) => mascotStatus.focus(conversationId, request),
    databaseRecovery: store.databaseRecoveryReport(),
    recordSystemSuspendInterval: (interval) => {
      agentThreads?.secrets.sweep();
      if (store.isDatabaseVacuuming()) {
        void databaseWrites.run(async () => {
          recordSystemSuspendInterval(store, interval, broadcast, broadcastSnapshot, turns, refreshProviderInfo.rediscoverAfterSystemResume);
        }).catch(() => undefined);
        return false;
      }
      return recordSystemSuspendInterval(store, interval, broadcast, broadcastSnapshot, turns, refreshProviderInfo.rediscoverAfterSystemResume);
    },
    prepareForUpdate: (operationId) => postReady.beforeUpdatePreparation(() => updatePreparation.prepare(operationId)),
    releaseUpdatePreparation: (operationId) => updatePreparation.release(operationId),
    readHtmlRender: (renderId) => { assertDatabaseReadable(); return store.htmlRenders.read(renderId); },
    attachmentConversations: (attachmentId) => {
      assertDatabaseReadable();
      return [...new Set([...store.attachmentConversationIds([attachmentId], { includeUnreadable: false }),
        ...queuedMessages?.editedAttachmentConversations(attachmentId) ?? []])];
    },
    attachmentMetadata: (attachmentId) => {
      assertDatabaseReadable();
      return queuedMessages?.editedAttachmentMetadata(attachmentId) ?? null;
    },
    deliverAgentSecret: (delivery) => agentThreads!.secrets.deliver(delivery),
    orphanedAgentSecrets: (requestIds) => agentThreads?.secrets.orphanedVaultRequests(requestIds) ?? [],
    resolveProjectPath: (request) => trackNonStorageOperation(async () => {
      if (runtimeSafetyLock) throw new Error(runtimeSafetyError("Project changes are unavailable in recovery safety mode."));
      assertDatabaseReadable();
      return (await resolveAuthoritativeProjectPath(store, request, projectIdentityAuthority)).absolute;
    }),
    editorContext: (filePath, conversationId) => trackNonStorageOperation(async () => {
      assertDatabaseReadable();
      return await resolveEditorContext(store, filePath, projectIdentityAuthority, runtimeSafetyLock, conversationId);
    }),
    privateConnectRequest: (subject, request) => {
      const refused = privateConnectRefusal(privateConnectAdmission, request.requestId);
      return refused ? Promise.resolve(refused) : trackNonStorageOperation(async () =>
        privateConnectRefusal(privateConnectAdmission, request.requestId) ?? await privateConnectGateway.request(subject, request));
    },
    preparePrivateConnectPrompt: (subject, request) => {
      const refused = privateConnectRefusal(privateConnectAdmission, request.requestId);
      return refused ? Promise.resolve(refused) : trackNonStorageOperation(async () =>
        privateConnectRefusal(privateConnectAdmission, request.requestId) ?? await privateConnectGateway.preparePrompt(subject, request));
    },
    commitPrivateConnectPrompt: (subject, request, preparationId) =>
      privateConnectRefusal(privateConnectAdmission, request.requestId) ?? privateConnectGateway.commitPrompt(subject, request, preparationId),
    forgetPrivateConnectTranscripts: (scope) => {
      if (updatePreparation.isAdmissionClosed()) return;
      if (scope.kind === "all") privateConnectGateway.reset();
      else privateConnectGateway.forgetConversation(scope.conversationId);
    },
    exportRecoveryData: (path, signal, exportOptions) =>
      updatePreparation.runDatabaseRecovery(async () => {
        if (runtimeSafetyLock) throw new Error(runtimeSafetyError("Database export is unavailable in recovery safety mode."));
        boot.activeRecoveryExports += 1;
        try {
          await store.whenDatabaseCompactionSettled();
          await initializedConversationAttachments.whenReconciled();
          if (exportOptions?.includeAttachments) return await store.exportRecoveryBundle(path, { signal });
          await writeDatabaseRecoveryExportFile(path, store.exportRecoveryData(), { signal });
          return { includeAttachments: false, attachments: 0, missingAttachments: 0 };
        } finally {
          boot.activeRecoveryExports -= 1;
        }
      }),
    importRecoveryData: (path, targetDirectory, signal, operationId) =>
      updatePreparation.runDatabaseRecovery(async () => {
        if (runtimeSafetyLock) throw new Error(runtimeSafetyError("Database import is unavailable in recovery safety mode."));
        if (!operationId) throw new Error("The database recovery import identity is required.");
        if (isWithinScratchRoot(dataDirectory, targetDirectory)) throw new Error(SCRATCH_RECOVERY_TARGET_REFUSAL);
        recoveryImportAdmission.begin();
        try {
          if (boot.activeRuntimeCommands > 0) await new Promise<void>((resolveDrain) => { runtimeCommandDrainWaiters.add(resolveDrain); });
          await recoveryImportAdmission.drain();
          await store.whenDatabaseCompactionSettled();
          await initializedConversationAttachments.whenReconciled();
          await postReady.identityRefresh;
          await postReady.artifactReconciliation;
          if (turns.activeConversationIds().length > 0 || store.hasRecordedActiveWorkspaceRun()
            || providerMaintenance.activeOperations().length > 0 || boot.activeProviderRefreshes > 0) {
            throw new Error("Database recovery cannot start while runtime work is active.");
          }
          await turns.drainSettlementTasks(signal);
          const result = await runRecoveryImportWorker({
            databasePath, defaultWorkspacePath: options.defaultWorkspacePath, recoveryPath: path,
            targetDirectory, operationId, signal,
            ...(recoveryImportFault ? { fault: { ...recoveryImportFault } } : {}),
          });
          await new ScratchWorkspace(store, dataDirectory).reconcile().catch(() => undefined);
          if (result.attachments && result.attachments > 0) {
            await initializedConversationAttachments.syncImportedReferences(store.attachments()).catch(() => undefined);
          }
          broadcastSnapshot();
          return result;
        } catch (error) {
          store.reconcileRecoveryImport();
          await reconcileRecoveryAttachmentStaging(dataDirectory, store.attachments()).catch(() => undefined);
          await initializedConversationAttachments.syncImportedReferences(store.attachments()).catch(() => undefined);
          broadcastSnapshot();
          throw error;
        } finally {
          recoveryImportAdmission.end();
        }
      }),
    close: (cause = "runtime-shutdown") => {
      if (closing) return closing;
      boot.closed = true;
      // Publish the shared result before shutdown callbacks run. Admission is
      // already closed, and every caller must observe the same cleanup proof.
      closing = Promise.resolve().then(async () => {
        const shutdownTrace = createTestShutdownTrace(dataDirectory);
        runtimeLifetimeAbort.abort(new Error("The runtime is shutting down."));
        store.beginShutdown();
        projectIdentities.dispose();
        snapshotBroadcasts.close();
        mascotStatus.close();
        watchers?.dispose();
        scheduledTasks?.dispose();
        delegation?.dispose();
        secureFileAuthorities.clear();
        try {
          await runRuntimeShutdownPhases({
            quiesceRuntimeWork: ({ deadlineAt }) => shutdownTrace.observe("commands", async () => {
              turnGitArtifacts.beginShutdown(deadlineAt);
              providers.beginShutdown(deadlineAt);
              await store.orchestration.lanes.close();
              unregisterRunControlEffects();
              await orchestrationEffects.stop();
              await gitInspectionLifecycle.cancelAndDrainWhile(async () => {
                await gitScanCoordinator.cancelAndDrainWhile(async () => {
                  await updatePreparation.drainTracked();
                  await projectIdentities.drain();
                });
              });
            }),
            independentDrains: [
              () => agentThreads?.creation.setup.shutdown(),
              () => shutdownTrace.observe("attachments", () => initializedConversationAttachments.close()),
              ({ deadlineAt }) => shutdownTrace.observe("terminals", () => terminals.disposeAll(deadlineAt)),
              () => shutdownTrace.observe("maintenance", () => providerMaintenance.dispose()),
            ],
            stopIsolatedRuns: () => shutdownTrace.observe("isolated-runs", () => isolatedRuns.dispose(cause)),
            disposeTurnsAndProviders: () => shutdownTrace.observe("turns-providers", () => turns.dispose(cause)),
            settleArtifacts: async () => {
              await shutdownTrace.observe("artifact-reconciliation", () => postReady.artifactReconciliation);
              await shutdownTrace.observe("artifact-settlement", () => turnGitArtifacts.settleShutdown());
            },
            terminateClients: () => shutdownTrace.observe("clients", () => runtimeSync.terminateAll((client) => client.terminate())),
            closeServer: () => settleAllOrThrow([
              shutdownTrace.observe("websocket", () => webSocketBoundary.close()),
              shutdownTrace.observe("http-server", () => new Promise<void>((resolveClose) => server.close(() => resolveClose()))),
            ]),
            closeStore: () => shutdownTrace.observe("store", () => store.backupAndClose()),
          });
        } catch (error) {
          shutdownTrace.failure(error instanceof RuntimeShutdownDeadlineError ? error.phase : null);
          throw error;
        }
      });
      return closing;
    },
  };
}
