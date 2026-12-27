import { join } from "node:path";
import { PROVIDER_IDS } from "../providers";
import { startIdleRateLimitRefresh } from "../runtime/provider-usage-refresh";
import { userCorrectableRuntimeError } from "../runtime-errors";
import { ScratchWorkspace } from "../runtime/scratch-workspace";
import { PostReadyWork, shellSnapshotDigest } from "../runtime/post-ready-work";
import { CommandIncidents } from "../runtime/command-incidents";
import { createTestStreamingTrace } from "../runtime/test-streaming-trace";
import { RuntimeUpdatePreparationGate } from "../runtime-update-preparation";
import { DatabaseRecoveryImportAdmission } from "../database-recovery-import-admission";
import { DATABASE_VACUUM_REFUSAL, DatabaseWriteGate } from "../runtime/database-write-gate";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState } from "./boot-state";
import type { StartupStage } from "./startup";

export function createRuntimeAdmission(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: { startup: StartupStage },
) {
  const { dataDirectory, runtimeSafetyLock } = stages.startup;
  const databasePath = join(dataDirectory, "inertia.sqlite");
  const runtimeLifetimeAbort = new AbortController();
  // These best-effort tasks can own Git or provider child processes. They
  // begin only after the worker has published runtime.ready so a slow scan
  // cannot consume the bounded startup/recovery window or taint a generation
  // that never became usable.
  const postReady = new PostReadyWork({
    isClosed: () => boot.closed, isBlocked: () => runtimeSafetyLock, track: (operation) => trackRuntimeOperation(operation),
    startBackups: () => { boot.store.startBackups(); boot.store.startCompaction(); },
    refreshProjectIdentities: () => boot.projectIdentities.refreshAll(boot.projectIdentityCandidates),
    afterProjectIdentityRefresh: () => boot.testOnlyProjectIdentityRefresh,
    reconcileWorkspaces: () => Promise.all([
      new ScratchWorkspace(boot.store, dataDirectory).reconcile().catch(() => undefined),
      boot.duoLaunchCoordinator.resumeComparisons(),
      Promise.resolve(boot.watchers?.resume()),
    ]),
    reconcileArtifacts: () => {
      boot.registerCheckpointCaptures();
      return boot.turnGitArtifacts.reconcile();
    },
    snapshotDigest: () => (boot.store.isDatabaseVacuuming() ? "" : shellSnapshotDigest(boot.currentSnapshot())),
    broadcastSnapshot: () => boot.broadcastSnapshot(),
    startProviderDiscovery: () => {
      if (!boot.enableProviders) return;
      void boot.refreshProviderInfo(undefined, true).then(async () => {
        // Remote version advisories are best-effort UI data and own no
        // shutdown resources.
        if (!boot.closed) await boot.providerMaintenance?.refresh(PROVIDER_IDS, false);
      }).catch(() => {
        if (boot.closed) return;
        boot.providerInfo = boot.providerInfo.map((provider) => ({
          ...provider,
          installState: "error",
          authState: "error",
          canRun: false,
          statusMessage: "Agent discovery failed",
        }));
        boot.broadcastSnapshot();
      });
      startIdleRateLimitRefresh(boot.providerUsage);
    },
  });
  const recoveryImportAdmission = new DatabaseRecoveryImportAdmission();
  const updatePreparation = new RuntimeUpdatePreparationGate({
    isClosed: () => boot.closed,
    activeRuntimeCommands: () => boot.activeRuntimeCommands,
    databaseRecoveryActive: () => recoveryImportAdmission.isActive(),
    agentWorkActive: (ignoringTurns = false) => (!ignoringTurns && boot.turns?.activeConversationIds().length !== 0)
      || boot.isolatedRuns?.activeCount() !== 0
      || boot.store.hasRecordedActiveWorkspaceRun(ignoringTurns),
    terminalActivity: () => boot.terminals.hasUpdateBlockingActivity(),
    providerMaintenanceActive: () => boot.providerMaintenance?.hasBlockingAuthority() ?? true,
    providerRefreshActive: () => boot.activeProviderRefreshes > 0,
    artifactReconciliationActive: () => postReady.artifactReconciliationActive,
    holdTerminalAdmission: () => boot.terminals.holdForUpdatePreparation(),
    releaseTerminalAdmission: () => boot.terminals.releaseUpdatePreparation(),
    drainAdditionalOperations: async () => {
      await boot.projectIdentities.drain();
      await postReady.artifactReconciliation;
    },
  });
  const trackRuntimeOperation = <T>(operation: () => Promise<T>): Promise<T> => updatePreparation.track(operation);
  const trackNonStorageOperation = async <T>(operation: () => Promise<T>): Promise<T> => {
    boot.activeNonStorageCommands += 1;
    try { return await trackRuntimeOperation(operation); } finally { boot.activeNonStorageCommands -= 1; }
  };
  const assertDatabaseReadable = (): void => {
    if (recoveryImportAdmission.isActive()) throw new Error("Database recovery is in progress. Try again after it finishes.");
    if (boot.store.isDatabaseVacuuming()) throw new Error(DATABASE_VACUUM_REFUSAL);
  };
  const databaseWrites = new DatabaseWriteGate({ isDatabaseVacuuming: () => boot.store.isDatabaseVacuuming(), whenDatabaseWritable: () => boot.store.whenDatabaseWritable() });
  const trackDatabaseWrite = <T>(operation: () => Promise<T>): Promise<T> => databaseWrites.run(() => trackRuntimeOperation(operation));
  const admitBackgroundWork = <T>(operation: () => Promise<T>): Promise<T> => recoveryImportAdmission.admit(() => trackDatabaseWrite(operation));
  const streamingTrace = createTestStreamingTrace(dataDirectory);
  const commandIncidents = CommandIncidents.fromSink(options.onIncident, options.runtimeGenerationId ?? null, userCorrectableRuntimeError);
  const send = commandIncidents.sender(streamingTrace);
  return {
    databasePath, runtimeLifetimeAbort, postReady, recoveryImportAdmission, updatePreparation,
    trackRuntimeOperation, trackNonStorageOperation, assertDatabaseReadable, databaseWrites,
    trackDatabaseWrite, admitBackgroundWork, streamingTrace, commandIncidents, send,
  };
}

export type AdmissionStage = ReturnType<typeof createRuntimeAdmission>;
