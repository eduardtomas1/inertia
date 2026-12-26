import WebSocket from "ws";
import { DEFAULT_REVIEW_SUMMARY_TIMEOUT_MS } from "../review-summary";
import { IsolatedRunController } from "../runtime/reviews/isolated-run-controller";
import { WorkspaceRunController } from "../runtime/workspace-run-controller";
import { startProjectAutoPull } from "../runtime/project-auto-pull";
import { messageSearchIndexIdle, startMessageSearchIndexing } from "../runtime/message-search-indexing";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { StorageStage } from "./store";
import type { ServicesStage } from "./workspace-services";
import type { ProviderRuntimeStage } from "./provider-runtime";
import type { SnapshotsStage } from "./snapshots";

export function createRunControllers(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: {
    startup: StartupStage;
    admission: AdmissionStage;
    storage: StorageStage;
    services: ServicesStage;
    providerRuntime: ProviderRuntimeStage;
    snapshots: SnapshotsStage;
  },
) {
  const { dataDirectory, runtimeSafetyLock } = stages.startup;
  const {
    runtimeLifetimeAbort, recoveryImportAdmission, updatePreparation, databaseWrites, trackDatabaseWrite,
    commandIncidents,
  } = stages.admission;
  const { store } = stages.storage;
  const { terminals } = stages.services;
  const { providers } = stages.providerRuntime;
  const { broadcast, broadcastSnapshot } = stages.snapshots;
  const workspaceRuns: WorkspaceRunController<WebSocket> = new WorkspaceRunController(
    store,
    terminals,
    broadcastSnapshot,
    () => boot.closed,
    (requestId, projectId, conversationId) => broadcast({
      type: "workspace.git.invalidated",
      requestId,
      projectId,
      conversationId,
    }),
  );
  boot.workspaceRuns = workspaceRuns;
  const isolatedRuns: IsolatedRunController<WebSocket> = new IsolatedRunController(
    store,
    providers,
    dataDirectory,
    broadcastSnapshot,
    {
      defaultTimeoutMs: options.reviewSummaryTimeoutMs ?? DEFAULT_REVIEW_SUMMARY_TIMEOUT_MS,
      lifetimeSignal: runtimeLifetimeAbort.signal,
      secretOutput: () => boot.agentThreads?.secrets.output,
    },
  );
  boot.isolatedRuns = isolatedRuns;
  startProjectAutoPull({
    store, workspaceRuns, signal: runtimeLifetimeAbort.signal, track: trackDatabaseWrite,
    idle: () => !boot.closed && !updatePreparation.isAdmissionClosed() && boot.activeRuntimeCommands === 0
      && !recoveryImportAdmission.isActive() && boot.turns?.activeConversationIds().length === 0 && isolatedRuns.activeCount() === 0 && !terminals.hasUpdateBlockingActivity(),
    reportIncident: commandIncidents.report, cleanupFailed: options.onOwnedProcessCleanupUnconfirmed,
  });
  const testMessageSearchIndexStartMs = process.env.NODE_ENV === "test" ? Number(process.env.INERTIA_TEST_MESSAGE_SEARCH_INDEX_START_MS ?? Number.NaN) : Number.NaN;
  startMessageSearchIndexing({
    signal: runtimeLifetimeAbort.signal, writes: databaseWrites,
    index: (budgetMs) => store.indexMessageSearchBatch(budgetMs),
    merge: (budgetMs) => store.mergeMessageSearchIndex(budgetMs),
    idle: () => messageSearchIndexIdle({
      closed: boot.closed, safetyLocked: Boolean(runtimeSafetyLock), updatePreparing: updatePreparation.isAdmissionClosed(),
      recoveryActive: recoveryImportAdmission.isActive() || boot.activeRecoveryExports > 0, activeRuntimeCommands: boot.activeRuntimeCommands,
      activeTurns: boot.turns?.activeConversationIds().length !== 0,
      activeRuns: isolatedRuns.activeCount() > 0 || store.hasRecordedActiveWorkspaceRun(),
      providerMaintenanceActive: boot.providerMaintenance?.activeOperations().length !== 0,
      backingUp: store.isDatabaseBackingUp(), compacting: store.isDatabaseCompacting(),
    }),
    ...(Number.isFinite(testMessageSearchIndexStartMs) ? { delays: { start: testMessageSearchIndexStartMs, busy: 50, settled: 200 } } : {}),
  });
  return { isolatedRuns, workspaceRuns };
}

export type RunControllersStage = ReturnType<typeof createRunControllers>;
