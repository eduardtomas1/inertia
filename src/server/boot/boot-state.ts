import type WebSocket from "ws";
import type {
  AppSnapshot,
  ProviderInfo,
  RuntimeMutationEvent,
  RuntimeSyncCursor,
} from "../../shared/contracts";
import type { RuntimeStore } from "../database";
import type { ProjectIdentityRefresher } from "../project-identity-refresh";
import type { ProviderMaintenanceController } from "../provider/maintenance-controller";
import type { recoverProviderMaintenanceJournal } from "../provider/maintenance-recovery";
import type { ProviderMetadata } from "../provider/metadata";
import type { createProviderInfoRefresh } from "../provider/provider-info-refresh";
import type { AgentThreadRuntime } from "../runtime/agent-thread-runtime";
import type { checkpointCaptureExecutor } from "../runtime/checkpoint-capture-executor";
import type { DelegationRuntime } from "../runtime/delegation/delegation-runtime";
import type { DuoLaunchCoordinator } from "../runtime/duo/duo-launch-coordinator";
import type { ProviderUsageRefreshDependencies } from "../runtime/provider-usage-refresh";
import type { IsolatedRunController } from "../runtime/reviews/isolated-run-controller";
import type { TurnController } from "../runtime/turns/turn-controller";
import type { WatcherRuntime } from "../runtime/watcher/watcher-runtime";
import type { WorkspaceRunController } from "../runtime/workspace-run-controller";
import type { initializeRuntimePersistence } from "../runtime-startup-recovery";
import type { RuntimeOptions } from "../runtime-types";
import type { TerminalManager } from "../terminal";
import type { TurnGitArtifactManager } from "../turn-git-artifacts";

export type RuntimePersistence = Awaited<ReturnType<typeof initializeRuntimePersistence>>;
export type ProviderMaintenanceRecovery = Awaited<ReturnType<typeof recoverProviderMaintenanceJournal>>;

export class RuntimeBootState {
  closed = false;
  activeRuntimeCommands = 0;
  activeNonStorageCommands = 0;
  activeRecoveryExports = 0;
  activeProviderRefreshes = 0;
  onDatabaseBackupCreated = (): void => undefined;
  providerInfo!: ProviderInfo[];
  recoveryBlockedProviders!: Set<ProviderInfo["id"]>;

  store!: RuntimeStore;
  testOnlyProjectIdentityRefresh: RuntimeOptions["testOnlyProjectIdentityRefresh"];
  projectIdentities!: ProjectIdentityRefresher;
  projectIdentityCandidates!: { id: string; path: string }[];
  turnGitArtifacts!: TurnGitArtifactManager;
  registerCheckpointCaptures!: ReturnType<typeof checkpointCaptureExecutor>;
  terminals!: TerminalManager;
  enableProviders!: boolean;
  currentSnapshot!: (sync?: RuntimeSyncCursor) => AppSnapshot;
  broadcast!: (event: RuntimeMutationEvent) => void;
  broadcastSnapshot!: () => void;
  workspaceRuns: WorkspaceRunController<WebSocket> | undefined;
  isolatedRuns: IsolatedRunController<WebSocket> | undefined;
  refreshProviderInfo!: ReturnType<typeof createProviderInfoRefresh>;
  providerMaintenance: ProviderMaintenanceController | undefined;
  providerUsage!: ProviderUsageRefreshDependencies<ProviderMetadata>;
  turns: TurnController | undefined;
  delegation: DelegationRuntime | undefined;
  agentThreads: AgentThreadRuntime | undefined;
  duoLaunchCoordinator!: DuoLaunchCoordinator;
  watchers: WatcherRuntime | undefined;
}
