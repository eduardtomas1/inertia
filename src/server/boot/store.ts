import { RuntimeStore } from "../database";
import { runtimeDatabaseCompactionBlocker } from "../persistence/database-compaction";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState } from "./boot-state";
import type { AdmissionStage } from "./admission";

export function openRuntimeStore(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: { admission: AdmissionStage },
) {
  const {
    databasePath, recoveryImportAdmission, updatePreparation, trackRuntimeOperation, databaseWrites,
  } = stages.admission;
  const testInitialBackupDelayMs = process.env.NODE_ENV === "test" ? Number(process.env.INERTIA_TEST_DATABASE_INITIAL_BACKUP_DELAY_MS ?? 0) : 0;
  const store = new RuntimeStore(
    databasePath,
    options.defaultWorkspacePath,
    {
      recoverInterruptedRuns: false, runtimeGenerationId: options.runtimeGenerationId, systemBootId: options.systemBootId,
      canStartDatabaseBackup: () =>
        !boot.closed
        && !recoveryImportAdmission.isActive()
        && boot.activeRecoveryExports === 0
        && boot.activeRuntimeCommands === 0
        && (boot.turns?.activeConversationIds().length ?? 0) === 0
        && !store?.isDatabaseCompacting(),
      databaseCompaction: {
        blockedReason: (mode) => runtimeDatabaseCompactionBlocker(mode, {
          closed: boot.closed, updatePreparing: updatePreparation.isAdmissionClosed(), recoveryActive: recoveryImportAdmission.isActive() || boot.activeRecoveryExports > 0,
          activeTurns: (boot.turns?.activeConversationIds().length ?? 0) > 0,
          activeRuns: (boot.isolatedRuns?.activeCount() ?? 0) > 0 || store.hasRecordedActiveWorkspaceRun(),
          providerMaintenanceActive: (boot.providerMaintenance?.activeOperations().length ?? 0) > 0, activeRuntimeCommands: boot.activeRuntimeCommands, activeNonStorageCommands: boot.activeNonStorageCommands, activeProviderRefreshes: boot.activeProviderRefreshes, activeBackgroundWrites: databaseWrites.activeWrites(),
        }),
        trackOperation: trackRuntimeOperation,
      },
      onDatabaseBackupCreated: () => boot.onDatabaseBackupCreated(),
      ...(testInitialBackupDelayMs > 0 ? { databaseBackupInitialDelayMs: testInitialBackupDelayMs } : {}),
    },
  );
  boot.store = store;
  return { store };
}

export type StorageStage = ReturnType<typeof openRuntimeStore>;
