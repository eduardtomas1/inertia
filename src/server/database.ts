import { LimitResetRepository } from "./persistence/limit-reset-repository";
import type { AttemptObserver } from "./orchestration-v2/attempt-fence";
import { OrchestratedTurnRepository } from "./orchestration-v2/turn-repository";
import type { CommandSource } from "./orchestration-v2/types";
import { RestartContinuationRepository } from "./persistence/restart-continuation-repository";
import { WorkspaceToolReads } from "./persistence/workspace-tool-reads";
import { HtmlRenderRepository } from "./persistence/html-render-repository";
import { SentToUserRepository } from "./persistence/sent-to-user-repository";
import { WatcherLinkRepository } from "./persistence/watcher-link-repository";
import { PullRequestFollowRepository } from "./persistence/pull-request-follow-repository";
import { ConversationErpBuildPolicyRepository } from "./persistence/conversation-erp-build-policy-repository";
import { CodexThreadToolPackRepository } from "./persistence/codex-thread-tool-pack-repository";
import { IdleCompactionCandidateRepository } from "./persistence/idle-compaction-candidate-repository";
import type { MessageSearchTarget } from "../shared/message-search";
import { PROVIDER_STOP_NOTICE_TITLE } from "../shared/activity-display";
import { cliConversationImport, cliSessionOwnership, importCliConversation, type CliConversationImportInput, type CliConversationImportRecord, type CliSessionOwnership } from "./persistence/cli-conversation-import";
import type { ConversationHistoryRequest } from "../shared/conversation-history";
import { closeDatabaseAfterBackupCancellation } from "./persistence/database-backup-close";
import type Database from "better-sqlite3";
import { dirname, resolve } from "node:path";
import {
  type AgentActivity,
  type AgentGoal,
  type AgentPlan,
  type AgentReasoning,
  type AgentTurn,
  type AppSettings,
  type AppSettingsUpdate,
  type AppSnapshot,
  type ChatAttachment,
  type ChatMessage,
  type CheckpointSummary,
  type Conversation,
  type ConversationDetail,
  type ConversationShell,
  type DiffReviewNote,
  type DiffReviewState,
  type DiffReviewSummary,
  type ModelSelection,
  type Project,
  type ProviderInfo,
  type SubagentTrace,
  type SubagentTraceStatus,
  type ThreadUsageSnapshot,
  type TurnGitArtifact,
  type WorkspaceRun,
} from "../shared/contracts";
import type { ModelBackendDefault, PersistedModelBackendProfile } from "../shared/backend-profile-settings";
import type { BackendCompatibilityProbeResult } from "../shared/backend-probe";
import type { PersistedProviderMetadata } from "./provider/metadata";
import { BackendProfileRepository } from "./persistence/backend-profile-repository";
import { AgentThreadManagementRepository } from "./persistence/agent-thread-management-repository";
import { ObservedChildRepository } from "./persistence/observed-child-repository";
import { AgentWorkflowRepository, type NativeAgentGoalMergeResult } from "./persistence/agent-workflow-repository";
import { ConversationRepository, type SettledConversationState } from "./persistence/conversation-repository";
import { ConversationGroupRepository } from "./persistence/conversation-group-repository";
import { ConversationSelectionRepository } from "./persistence/conversation-selection-repository";
import { ConversationContextPacketRepository } from "./persistence/conversation-context-packet-repository";
import { ConversationWorktreeRepository } from "./persistence/conversation-worktree-repository";
import {
  createDuoConversationsAtomically,
  type DuoConversationPlan,
} from "./persistence/duo-conversation-creation";
import { DatabaseBackupManager, type DatabaseBackupResult, type DatabaseRecoveryReport, recoverDatabaseOnStartup } from "./persistence/database-recovery";
import { DatabaseCompactionManager, type DatabaseCompactionOptions } from "./persistence/database-compaction";
import type { DatabaseCompactionSummary, DatabaseStorageStatus } from "../shared/database-storage";
import { reconcileRecoveryImportJournal } from "./persistence/database-recovery-import";
import { DATABASE_RECOVERY_EXPORT_MAX_BYTES, type DatabaseRecoveryExportResultSummary, type DatabaseRecoveryImportResult } from "./persistence/database-export";
import { exportDatabaseRecoveryBundle, importDatabaseRecoveryFile } from "./persistence/database-recovery-bundle";
import { recoveryImportWriters } from "./persistence/recovery-import-writers";
import { isWithinScratchRoot, SCRATCH_RECOVERY_TARGET_REFUSAL } from "./scratch-root";
import { exportDatabaseRecoveryData, importDatabaseRecoveryData, type DatabaseRecoveryImportOptions } from "./persistence/database-recovery-store";
import { ExecutionLedgerRepository } from "./persistence/execution-ledger-repository";
import { GitArtifactRepository } from "./persistence/git-artifact-repository";
import { migrateRuntimeDatabase } from "./persistence/migrations/runtime-catalog";
import { assertNotPreMergeOrchestratorV2Database } from "./persistence/orchestrator-v2-development-database";
import { openRuntimeConnection } from "./persistence/runtime-connection-pragmas";
import { openRuntimeDatabaseFile } from "./persistence/runtime-database-file";
import { requireRow } from "./persistence/required-row";
import { ProviderMetadataRepository } from "./persistence/provider-metadata-repository";
import { ProviderRunOwnershipRepository } from "./persistence/provider-run-ownership-repository";
import { ProjectRepository } from "./persistence/project-repository";
import {
  PairedLaunchRepository,
  type PairedLaunchComparisonPlan,
  type PairedLaunchSidePlan,
  type StoredPairedLaunch,
} from "./persistence/paired-launch-repository";
import { RecoveryRepository } from "./persistence/recovery-repository";
import { ReviewRepository } from "./persistence/review-repository";
import { ReviewTeamRepository } from "./persistence/review-team-repository";
import { UsageLimitsRepository } from "./persistence/usage-limits-repository";
import { SettingsRepository } from "./persistence/settings-repository";
import { SnapshotRepository, type RecentConversationLimits } from "./persistence/snapshot-repository";
import { ConversationWorkAuthority, storedConversationWorkspaceResolver } from "./persistence/stored-conversation-workspace";
import { SystemSuspendRepository } from "./persistence/system-suspend-repository";
import { TranscriptRepository } from "./persistence/transcript-repository";
import { QueuedMessageRepository } from "./persistence/queued-message-repository";
import { ScheduledTaskRepository } from "./persistence/scheduled-task-repository";
import { TurnLedgerRepository, type DailyWorkRange, type UsageDashboardRange } from "./persistence/turn-ledger-repository";
import type { UsagePricing } from "./usage/price-list";
import { settleProjectedAgentTurn } from "./persistence/turn-settlement-projection";
import { WorkspaceRunRepository } from "./persistence/workspace-run-repository";
import { backgroundTasks } from "./persistence/background-task-repository";
import { indexMessageSearchBatch, mergeMessageSearchIndex, type MessageSearchIndexProgress } from "./persistence/message-search-indexer";
import type { BackgroundTaskCursor, BackgroundTasksResult } from "../shared/background-tasks";
import type { ArchivedConversationsPage, ArchivedConversationsRequest } from "../shared/archived-conversations";
import type { ActivityDetailReadResult } from "../shared/activity-detail";
import type { AgentTurnRow, ConversationRow, ProjectRow } from "./persistence/rows";
import type {
  AgentTurnLifecycleUpdate,
  BackendKeyCheck,
  AgentTurnSettlementResult,
  AgentTurnSettlementUpdate,
  BeginAgentTurnInput,
  CompleteTurnGitArtifactInput,
  CreateAgentTurnInput,
  CreateMessageOptions,
  CreateTurnGitArtifactInput,
  NewConversationOptions,
  RuntimeStoreSnapshot,
  StoredModelBackendProfile,
  StoredTurnGitArtifact,
  UpsertSubagentTraceInput,
  UpsertSubagentTraceResult,
} from "./persistence/types";
import type { WorktreeFilesystemReceipt } from "./worktree-filesystem-identity";
export { RecordNotFoundError } from "./persistence/errors";
export type * from "./database-public-types";

export class RuntimeStore {
  private readonly database: Database.Database;
  private readonly backupManager: DatabaseBackupManager;
  private readonly compactionManager: DatabaseCompactionManager;
  private readonly recoveryReport: DatabaseRecoveryReport;
  private readonly backendProfileRepository: BackendProfileRepository;
  private readonly agentWorkflowRepository: AgentWorkflowRepository;
  readonly agentThreadManagement: AgentThreadManagementRepository;
  readonly observedChildren: ObservedChildRepository;
  private readonly conversationRepository: ConversationRepository;
  readonly contextPackets: ConversationContextPacketRepository;
  readonly conversationWorktrees: ConversationWorktreeRepository;
  private readonly executionLedgerRepository: ExecutionLedgerRepository;
  private readonly gitArtifactRepository: GitArtifactRepository;
  private readonly providerMetadataRepository: ProviderMetadataRepository; readonly providerRunOwnership: ProviderRunOwnershipRepository;
  private readonly projectRepository: ProjectRepository;
  private readonly pairedLaunchRepository: PairedLaunchRepository;
  private readonly recoveryRepository: RecoveryRepository;
  private readonly reviewRepository: ReviewRepository;
  readonly reviewTeams: ReviewTeamRepository;
  readonly usageLimits: UsageLimitsRepository;
  private readonly settingsRepository: SettingsRepository;
  private readonly snapshotRepository: SnapshotRepository;
  readonly systemSuspends: SystemSuspendRepository;
  readonly transcriptRepository: TranscriptRepository;
  readonly limitResets: LimitResetRepository;
  readonly queuedMessages: QueuedMessageRepository;
  readonly scheduledTasks: ScheduledTaskRepository;
  readonly htmlRenders: HtmlRenderRepository;
  readonly sentToUser: SentToUserRepository;
  readonly erpBuildPolicies = new ConversationErpBuildPolicyRepository(() => this.database);
  readonly conversationGroups: ConversationGroupRepository;
  readonly conversationSelection: ConversationSelectionRepository;
  readonly codexThreadToolPacks = new CodexThreadToolPackRepository(() => this.database); readonly idleCompactionCandidates = new IdleCompactionCandidateRepository(() => this.database);
  readonly watcherLinks: WatcherLinkRepository;
  readonly pullRequestFollows: PullRequestFollowRepository;
  readonly turnLedgerRepository: TurnLedgerRepository;
  readonly orchestration: OrchestratedTurnRepository;
  private readonly workspaceRunRepository: WorkspaceRunRepository;
  private readonly recoveryExportMaxBytes: number;
  readonly conversationWork = new ConversationWorkAuthority(storedConversationWorkspaceResolver(this));
  constructor(
    databasePath: string,
    _defaultWorkspacePath: string,
    options: {
      runtimeGenerationId?: string; systemBootId?: string;
      onDatabaseBackupCreated?: (result: DatabaseBackupResult) => void;
      canStartDatabaseBackup?: () => boolean;
      databaseBackupQuietGraceMs?: number; databaseBackupInitialDelayMs?: number;
      databaseCompaction?: DatabaseCompactionOptions;
      recoverInterruptedRuns?: boolean;
      recoveryExportMaxBytes?: number;
    } = {},
  ) {
    this.recoveryExportMaxBytes = Math.min(
      DATABASE_RECOVERY_EXPORT_MAX_BYTES,
      Math.max(1, Math.trunc(
        options.recoveryExportMaxBytes ?? DATABASE_RECOVERY_EXPORT_MAX_BYTES,
      )),
    );
    assertNotPreMergeOrchestratorV2Database(databasePath);
    this.recoveryReport = recoverDatabaseOnStartup(databasePath);
    this.database = openRuntimeDatabaseFile(databasePath);
    this.backupManager = new DatabaseBackupManager(
      this.database,
      databasePath,
      {
        canStartBackup: options.canStartDatabaseBackup,
        quietGraceMs: options.databaseBackupQuietGraceMs, initialDelayMs: options.databaseBackupInitialDelayMs,
        onError: () => {
          console.error("The scheduled database backup failed.");
        },
        onCreated: options.onDatabaseBackupCreated,
      },
    );
    this.compactionManager = new DatabaseCompactionManager(
      this.database,
      databasePath,
      this.backupManager,
      options.databaseCompaction,
    );
    this.backendProfileRepository = new BackendProfileRepository({
      database: this.database,
      requireProject: (projectId) => this.requireProject(projectId),
    });
    this.agentWorkflowRepository = new AgentWorkflowRepository({
      database: this.database,
      requireConversation: (conversationId) => this.requireConversation(conversationId),
    });
    this.agentThreadManagement = new AgentThreadManagementRepository(this.database);
    this.observedChildren = new ObservedChildRepository(this.database);
    this.providerMetadataRepository = new ProviderMetadataRepository(this.database);
    this.providerRunOwnership = new ProviderRunOwnershipRepository(this.database,
      (identity, cleanup) => this.orchestration.cleanup(identity, cleanup));
    this.pairedLaunchRepository = new PairedLaunchRepository(this.database);
    this.recoveryRepository = new RecoveryRepository(this.database);
    this.limitResets = new LimitResetRepository(this.database);
    this.queuedMessages = new QueuedMessageRepository(this.database);
    this.scheduledTasks = new ScheduledTaskRepository(this.database);
    this.htmlRenders = new HtmlRenderRepository(this.database, this);
    this.sentToUser = new SentToUserRepository(this.database, this);
    this.projectRepository = new ProjectRepository({
      database: this.database,
      requireProject: (projectId) => this.requireProject(projectId),
    });
    this.usageLimits = new UsageLimitsRepository(this.database);
    this.settingsRepository = new SettingsRepository({ database: this.database });
    this.conversationRepository = new ConversationRepository({
      database: this.database,
      requireConversation: (conversationId) => this.requireConversation(conversationId),
      requireProject: (projectId) => this.requireProject(projectId),
      selectProject: (projectId) => this.projectRepository.select(projectId),
      state: () => this.settingsRepository.state(),
      touchProject: (projectId, timestamp) => this.projectRepository.touch(projectId, timestamp),
    });
    this.contextPackets = new ConversationContextPacketRepository({
      database: this.database,
      conversationPath: (conversationId) =>
        this.conversationRepository.path(conversationId),
      requireConversation: (conversationId) => this.requireConversation(conversationId),
      requireProject: (projectId) => this.requireProject(projectId), createUserMessage: (conversationId, content, attachments, options) =>
        this.transcriptRepository.createMessage(
          conversationId, content, "user", attachments, null, undefined, options,
        ),
    });
    this.conversationGroups = new ConversationGroupRepository(this.database);
    this.conversationSelection = new ConversationSelectionRepository(this.database, this.conversationRepository, this.conversationGroups);
    this.watcherLinks = new WatcherLinkRepository({ database: this.database, conversations: this.conversationRepository, turnReads: () => this.contextPackets.turnReads });
    this.conversationWorktrees = new ConversationWorktreeRepository(
      this.database,
      (conversationId) => this.requireConversation(conversationId),
    );
    this.reviewTeams = new ReviewTeamRepository(this.database);
    this.reviewRepository = new ReviewRepository({
      database: this.database,
      requireConversation: (conversationId) => this.requireConversation(conversationId),
    });
    this.snapshotRepository = new SnapshotRepository({
      database: this.database,
      contextPackets: (conversationId, messageIds) => this.contextPackets.list(conversationId, messageIds),
    });
    this.executionLedgerRepository = new ExecutionLedgerRepository({
      assertAgentTurnIdentity: (conversationId, runId, turnId) =>
        this.assertAgentTurnIdentity(conversationId, runId, turnId),
      database: this.database,
      requireAgentTurn: (turnId) => this.requireAgentTurn(turnId),
      requireConversation: (conversationId) => this.requireConversation(conversationId),
      requireProject: (projectId) => this.requireProject(projectId),
    });
    this.gitArtifactRepository = new GitArtifactRepository({
      agentTurn: (turnId) => this.agentTurn(turnId),
      checkpoint: (checkpointId) => this.checkpoint(checkpointId),
      database: this.database,
    });
    this.turnLedgerRepository = new TurnLedgerRepository({
      createMessage: (...message) => this.createMessage(...message),
      database: this.database,
      requireAgentTurn: (turnId) => this.requireAgentTurn(turnId),
      requireConversation: (conversationId) => this.requireConversation(conversationId),
      conversationContextDeliveries: (conversationId, packetIds) =>
        this.contextPackets.materialize(conversationId, packetIds).deliveries,
    });
    this.systemSuspends = new SystemSuspendRepository(this.database);
    this.pullRequestFollows = new PullRequestFollowRepository(this.database);
    this.orchestration = new OrchestratedTurnRepository(this.database, this, options.runtimeGenerationId, options.systemBootId);
    this.transcriptRepository = new TranscriptRepository({
      assertAgentTurnIdentity: (conversationId, runId, turnId) =>
        this.assertAgentTurnIdentity(conversationId, runId, turnId),
      database: this.database,
      requireAgentTurn: (turnId) => this.requireAgentTurn(turnId),
      requireConversation: (conversationId) => this.requireConversation(conversationId),
      touchProject: (projectId, timestamp) => this.projectRepository.touch(projectId, timestamp),
    });
    this.workspaceRunRepository = new WorkspaceRunRepository({
      database: this.database,
      requireConversation: (conversationId) => this.requireConversation(conversationId),
      requireProject: (projectId) => this.requireProject(projectId),
    });
    try {
      openRuntimeConnection(this.database, migrateRuntimeDatabase);
      this.orchestration.maintainProjections();
      this.agentThreadManagement.recoverInterrupted();
      this.contextPackets.recoverInterruptedAgentRequests();
      this.projectRepository.enrollMissingPaths();
      reconcileRecoveryImportJournal(this.database);
      this.settingsRepository.initialize();
      if (options.recoverInterruptedRuns !== false) this.recoverInterruptedRuns();
    } catch (error) {
      if (this.database.open) this.database.close();
      throw error;
    }
  }

  close(): void {
    this.compactionManager.stop();
    this.backupManager.stop();
    this.conversationWork.clear();
    this.conversationGroups.contextUndo.clear();
    if (this.database.open) this.database.close();
  }

  startBackups(): void {
    this.backupManager.start();
  }

  startCompaction(): void { this.compactionManager.start(); }
  databaseStorageStatus(): DatabaseStorageStatus { return this.compactionManager.status(); }
  compactDatabase(): Promise<{ storage: DatabaseStorageStatus; compaction: DatabaseCompactionSummary }> { return this.compactionManager.compactNow(); }
  isDatabaseCompacting(): boolean { return this.compactionManager.isCompacting(); }
  isDatabaseVacuuming(): boolean { return this.compactionManager.isHoldingExclusiveWork(); }
  isDatabaseBackingUp(): boolean { return this.backupManager.isBackingUp(); }
  whenDatabaseWritable(): Promise<void> { return this.compactionManager.whenWritable(); }
  whenDatabaseCompactionSettled(): Promise<void> { return this.compactionManager.whenSettled(); }

  createInitialBackup(options: { quietGraceMs?: number } = {}): Promise<DatabaseBackupResult | null> {
    return this.backupManager.requestInitialBackup(options.quietGraceMs ?? 0);
  }

  createBackup(): Promise<DatabaseBackupResult> {
    return this.backupManager.createBackup();
  }

  databaseRecoveryReport(): DatabaseRecoveryReport {
    return this.recoveryReport;
  }

  private recoveryWriters() {
    return recoveryImportWriters({
      database: this.database, createProject: (name, path, identity) => this.createProject(name, path, identity),
      createConversation: (projectId, title, conversation) => this.createConversation(projectId, title, conversation),
      createRecoveredMessage: (...message) => { this.transcriptRepository.createRecoveredMessage(...message); },
    });
  }
  exportRecoveryData(): string { return exportDatabaseRecoveryData(this.database, this.recoveryExportMaxBytes); }
  exportRecoveryBundle(outputPath: string, options: { readonly signal?: AbortSignal; readonly maxAttachmentBytes?: number; readonly maxTotalAttachmentBytes?: number } = {}): Promise<DatabaseRecoveryExportResultSummary> {
    return exportDatabaseRecoveryBundle({ database: this.database, dataDirectory: dirname(resolve(this.database.name)), outputPath, maxExportBytes: this.recoveryExportMaxBytes, ...options });
  }
  async importRecoveryData(serialized: string, authorizedRoot: string, options: DatabaseRecoveryImportOptions = {}): Promise<DatabaseRecoveryImportResult> {
    if (isWithinScratchRoot(dirname(resolve(this.database.name)), authorizedRoot)) throw new Error(SCRATCH_RECOVERY_TARGET_REFUSAL);
    return importDatabaseRecoveryData(this.database, serialized, authorizedRoot, this.recoveryWriters(), options);
  }
  async importRecoveryFile(recoveryPath: string, authorizedRoot: string, options: DatabaseRecoveryImportOptions = {}): Promise<DatabaseRecoveryImportResult> {
    const dataDirectory = dirname(resolve(this.database.name));
    if (isWithinScratchRoot(dataDirectory, authorizedRoot)) throw new Error(SCRATCH_RECOVERY_TARGET_REFUSAL);
    return importDatabaseRecoveryFile({ database: this.database, dataDirectory, recoveryPath, authorizedRoot, writers: this.recoveryWriters(), importOptions: options, maxExportBytes: this.recoveryExportMaxBytes });
  }

  reconcileRecoveryImport(): void {
    reconcileRecoveryImportJournal(this.database);
  }

  beginShutdown(): void {
    this.compactionManager.beginShutdown();
    this.backupManager.beginShutdown();
  }

  async backupAndClose(): Promise<void> {
    return closeDatabaseAfterBackupCancellation(this.database, this.backupManager, this.compactionManager);
  }

  snapshot(providers: ProviderInfo[] = []): RuntimeStoreSnapshot {
    return this.snapshotRepository.snapshot(providers);
  }

  get promptPresets() { return this.snapshotRepository.promptPresets; }
  get todos() { return this.snapshotRepository.todos; }
  customAgents() { return this.snapshotRepository.customAgents; }
  get projectProfiles() { return this.snapshotRepository.projectProfiles; }
  get library() { return this.snapshotRepository.library; }
  get restartContinuations() { return RestartContinuationRepository.for(this.database); }
  get workspaceToolReads() { return new WorkspaceToolReads(this.database); }

  shellSnapshot(providers: ProviderInfo[] = []): AppSnapshot {
    return {
      ...this.snapshotRepository.shellSnapshot(providers),
      databaseBackup: this.backupManager.status(),
    };
  }

  conversationShell(conversationId: string): ConversationShell | null {
    return this.snapshotRepository.conversationShell(conversationId);
  }

  projects(): Project[] { return this.snapshotRepository.projects(); }
  conversationIds(): string[] { return this.snapshotRepository.conversationIds(); }
  projectConversations(projectId: string): ConversationShell[] { return this.snapshotRepository.projectConversations(projectId); }
  archivedConversations(request: ArchivedConversationsRequest): ArchivedConversationsPage { return this.snapshotRepository.archivedConversations(request); }
  activityDetail(conversationId: string, activityId: string): ActivityDetailReadResult | null { return this.snapshotRepository.activityDetail(conversationId, activityId); }

  conversationDetail(conversationId: string): ConversationDetail | null {
    return this.snapshotRepository.conversationDetail(conversationId);
  }

  conversationHistory(conversationId: string, request?: ConversationHistoryRequest): ConversationDetail | null {
    return this.snapshotRepository.conversationHistory(conversationId, request);
  }

  recentConversationDetail(conversationId: string, limits: RecentConversationLimits) { return this.snapshotRepository.recentConversationDetail(conversationId, limits); }

  loadProviderMetadata = (): PersistedProviderMetadata[] => this.providerMetadataRepository.load();
  saveProviderMetadata = (metadata: PersistedProviderMetadata): void => this.providerMetadataRepository.save(metadata);

  createProject(
    name: string,
    projectPath: string,
    identity: Parameters<ProjectRepository["create"]>[2] = {},
  ): Project {
    return this.projectRepository.create(name, projectPath, identity);
  }

  updateProject(projectId: string, update: Parameters<ProjectRepository["update"]>[1]): Project {
    return this.projectRepository.update(projectId, update);
  }

  rebindScratchProject(projectId: string, path: string): Project {
    return this.projectRepository.rebindScratch(projectId, path);
  }

  bindScratchFolder(conversationId: string, path: string): Conversation {
    return this.conversationRepository.bindScratchFolder(conversationId, path);
  }

  removeProject(projectId: string, recoveryRecords: readonly { turnId: string; runId: string }[] = []): void {
    this.conversationWorktrees.assertProjectRemovalAllowed(projectId);
    this.projectRepository.remove(projectId, recoveryRecords);
  }

  selectProject(projectId: string): void {
    this.projectRepository.select(projectId);
  }

  markConversationUnread(conversationId: string): void { this.conversationRepository.markUnread(conversationId); }
  regenerateConversationTitle(conversationId: string): void { this.conversationRepository.regenerateTitle(conversationId); }
  lockConversationTitle(conversationId: string): void { this.conversationRepository.lockTitle(conversationId); }
  conversationTitleLocked(conversationId: string): boolean { return this.conversationRepository.titleLocked(conversationId); }
  firstUserMessage(conversationId: string, maxChars: number): { id: string; content: string } | null { return this.conversationRepository.firstUserMessage(conversationId, maxChars); }

  createConversation(projectId: string, title: string, options: NewConversationOptions = {}): Conversation { return this.conversationRepository.create(projectId, title, options); }
  importCliConversation(input: CliConversationImportInput): string { return importCliConversation(this.database, this.conversationRepository, this.transcriptRepository, this.turnLedgerRepository, input); }
  cliConversationImport(conversationId: string): CliConversationImportRecord | null { return cliConversationImport(this.database, conversationId); }
  cliSessionOwnership(providerId: "codex" | "claude", sessionId: string): CliSessionOwnership { return cliSessionOwnership(this.database, providerId, sessionId); }

  createDuoConversations(
    launchId: string,
    sides: readonly [DuoConversationPlan, DuoConversationPlan],
    comparison: DuoConversationPlan | null,
    now = new Date().toISOString(),
  ) {
    return createDuoConversationsAtomically(
      this.database,
      this.conversationRepository,
      this.pairedLaunchRepository,
      launchId,
      sides,
      comparison,
      now,
    );
  }

  selectConversation(conversationId: string): void {
    this.conversationRepository.select(conversationId);
  }

  assertConversationProvider(conversationId: string, providerId: Conversation["providerId"]): void { this.conversationRepository.assertProvider(conversationId, providerId); }
  hasConversationMessages(conversationId: string): boolean {
    return this.conversationRepository.hasMessages(conversationId);
  }

  hasConversationTurns(conversationId: string): boolean {
    return this.conversationRepository.hasTurns(conversationId);
  }

  updateConversation(conversationId: string, update: Partial<Pick<Conversation, "title" | "providerId" | "modelSelection" | "continuationIdentity" | "model" | "reasoningEffort" | "interactionMode" | "accessMode" | "branch" | "worktreePath" | "providerSessionId" | "status" | "attentionKind" | "pinnedAt" | "snoozedUntil">>): Conversation {
    return this.conversationRepository.update(conversationId, update);
  }

  createAgentTurn(input: CreateAgentTurnInput): AgentTurn {
    return this.turnLedgerRepository.create(input);
  }

  beginAgentTurn(input: BeginAgentTurnInput): { message: ChatMessage; turn: AgentTurn } {
    return this.turnLedgerRepository.begin(input);
  }

  beginOrchestratedAgentTurn(input: BeginAgentTurnInput, source?: CommandSource): { message: ChatMessage; turn: AgentTurn } {
    return this.orchestration.admit(input, () => this.turnLedgerRepository.begin(input), source);
  }

  beginPairedAgentTurns(
    launchId: string,
    inputs: readonly [BeginAgentTurnInput, BeginAgentTurnInput],
    now = new Date().toISOString(),
  ): [{ message: ChatMessage; turn: AgentTurn }, { message: ChatMessage; turn: AgentTurn }] {
    return this.orchestration.admitPair(() => [
      this.beginOrchestratedAgentTurn(inputs[0]), this.beginOrchestratedAgentTurn(inputs[1]),
    ], (queued) => this.pairedLaunchRepository.attachTurns(launchId, [queued[0].turn.id, queued[1].turn.id], now));
  }

  createPairedLaunch(
    launchId: string,
    sides: [PairedLaunchSidePlan, PairedLaunchSidePlan],
    now = new Date().toISOString(),
    comparison: PairedLaunchComparisonPlan | null = null,
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.create(
      launchId,
      sides,
      now,
      comparison,
    );
  }

  pairedLaunch(launchId: string): StoredPairedLaunch {
    return this.pairedLaunchRepository.get(launchId);
  }

  findPairedLaunch(launchId: string): StoredPairedLaunch | null {
    return this.pairedLaunchRepository.find(launchId);
  }

  pendingPairedLaunchIds(projectIds: readonly string[], limit: number, page = 0) { return this.pairedLaunchRepository.pendingLaunchIdsForProjects(projectIds, limit, page); }
  pairedLaunchIdsForDeletionRecovery(scope: { conversationId: string } | { projectId: string }, limit: number) { return this.pairedLaunchRepository.deletionRecoveryLaunchIds(scope, limit); }
  assertConversationDeletionAllowed(conversationId: string): void {
    this.pairedLaunchRepository.assertConversationDeletionAllowed(
      conversationId,
    );
  }

  assertProjectDeletionAllowed(projectId: string): void {
    this.pairedLaunchRepository.assertProjectDeletionAllowed(projectId);
    this.conversationWorktrees.assertProjectRemovalAllowed(projectId);
  }

  assertDuoComparisonTurnAllowed(conversationId: string, authorizedLaunchId?: string): void {
    this.pairedLaunchRepository.assertComparisonTurnAllowed(conversationId, authorizedLaunchId);
  }

  pairedLaunchForTurn(turnId: string) { return this.pairedLaunchRepository.launchForTurn(turnId); }

  pairedLaunchComparisonIds(): string[] { return this.pairedLaunchRepository.comparisonLaunchIds(); }
  claimPairedLaunchComparison(
    launchId: string,
    retry: boolean,
    now = new Date().toISOString(),
  ): boolean {
    return this.pairedLaunchRepository.claimComparison(launchId, retry, now);
  }

  attachPairedLaunchComparisonTurn(
    launchId: string,
    turnId: string,
    now = new Date().toISOString(),
  ): void { this.pairedLaunchRepository.attachComparisonTurn(launchId, turnId, now); }

  markPairedLaunchComparisonRunning(
    launchId: string,
    turnId: string,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.markComparisonRunning(launchId, turnId, now);
  }

  settlePairedLaunchComparisonTurn(
    launchId: string,
    turnId: string,
    status: Parameters<PairedLaunchRepository["settleComparisonTurn"]>[2],
    cause: string | null = null,
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.settleComparisonTurn(
      launchId, turnId, status, new Date().toISOString(), cause,
    );
  }

  failPairedLaunchComparison(
    launchId: string,
    state: "failed" | "interrupted",
    message: string,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.failComparison(launchId, state, message, now);
  }

  notePairedLaunchComparisonWaiting(launchId: string, message: string, requeue: boolean): StoredPairedLaunch { return this.pairedLaunchRepository.noteComparisonWaiting(launchId, message, requeue, new Date().toISOString()); }

  cancelPairedLaunchComparison(
    launchId: string,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.cancelComparison(launchId, now);
  }

  beginPairedLaunchWorktreeCreation(
    launchId: string,
    ordinal: 0 | 1,
    worktreePath: string,
    branch: string,
    ownershipToken: string,
  ): void {
    this.pairedLaunchRepository.beginWorktreeCreation(
      launchId,
      ordinal,
      worktreePath,
      branch,
      ownershipToken,
    );
  }

  rejectPairedLaunchWorktreeCreation(
    launchId: string,
    ordinal: 0 | 1,
  ): void {
    this.pairedLaunchRepository.rejectWorktreeCreation(launchId, ordinal);
  }

  recordPairedLaunchWorktreeCleanupOwnership(
    launchId: string,
    ordinal: 0 | 1,
    plannedWorktreePath: string,
    createdWorktreePath: string,
    branch: string,
    head: string,
    worktreeId: string,
    repositoryIdentity: string,
    ownershipToken: string,
    filesystemReceipt: WorktreeFilesystemReceipt,
  ): void {
    this.pairedLaunchRepository.recordWorktreeCleanupOwnership(
      launchId,
      ordinal,
      plannedWorktreePath,
      createdWorktreePath,
      branch,
      head,
      worktreeId,
      repositoryIdentity,
      ownershipToken,
      filesystemReceipt,
    );
  }

  recordPairedLaunchBranchCleanupOutcome(
    launchId: string,
    ordinal: 0 | 1,
    outcome: "absent" | "retained",
  ): void {
    this.pairedLaunchRepository.recordBranchCleanupOutcome(
      launchId,
      ordinal,
      outcome,
    );
  }

  recordPairedLaunchWorktreeCleanupObservation(
    launchId: string,
    ordinal: 0 | 1,
    outcome: "absent" | "retained",
    observation: {
      topology: "owned" | "conflict" | null;
      path: string | null;
      branch: string | null;
      head: string | null;
    },
  ): void {
    this.pairedLaunchRepository.recordWorktreeCleanupObservation(
      launchId,
      ordinal,
      outcome,
      observation,
    );
  }

  requestPairedLaunchCancellation(
    launchId: string,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.requestCancel(launchId, now);
  }

  claimPairedLaunchDispatch(
    launchId: string,
    now = new Date().toISOString(),
  ): boolean {
    return this.pairedLaunchRepository.claimDispatch(launchId, now);
  }

  finishPairedLaunchDispatch(
    launchId: string,
    started: readonly [boolean, boolean],
    failure: string | null = null,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.finishDispatch(
      launchId,
      started,
      now,
      failure,
    );
  }

  finishPairedLaunchCancellation(
    launchId: string,
    failure: string | null = null,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.finishCancellation(launchId, now, failure);
  }

  recoverRequestedPairedLaunchCancellations(now = new Date().toISOString()): StoredPairedLaunch[] {
    return this.pairedLaunchRepository.recoverRequestedCancellations(now);
  }

  failPairedLaunch(
    launchId: string,
    state: "failed" | "interrupted" | "recovery-required",
    message: string,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.fail(launchId, state, message, now);
  }

  acknowledgeInterruptedPairedLaunch(
    launchId: string,
    now = new Date().toISOString(),
  ): StoredPairedLaunch {
    return this.pairedLaunchRepository.acknowledgeInterrupted(launchId, now);
  }

  recoverInterruptedPairedLaunches(
    now = new Date().toISOString(),
  ): StoredPairedLaunch[] {
    return this.pairedLaunchRepository.recoverInterrupted(now);
  }

  agentTurn(turnId: string): AgentTurn {
    return this.turnLedgerRepository.get(turnId);
  }

  agentTurnForRun(runId: string): AgentTurn | null {
    return this.turnLedgerRepository.forRun(runId);
  }

  latestAgentTurnForConversation(conversationId: string): AgentTurn | null {
    return this.turnLedgerRepository.latestForConversation(conversationId);
  }

  assertAgentTurnIdentity(conversationId: string, runId: string, turnId: string): AgentTurn {
    return this.turnLedgerRepository.assertIdentity(conversationId, runId, turnId);
  }

  agentTurnsForConversation(conversationId: string): AgentTurn[] {
    return this.turnLedgerRepository.forConversation(conversationId);
  }

  unfinishedAgentTurns(): AgentTurn[] {
    return this.turnLedgerRepository.unfinished();
  }

  createMissingTurnGitArtifacts(input: (turn: AgentTurn) => CreateTurnGitArtifactInput): void {
    this.gitArtifactRepository.createMany(this.turnLedgerRepository.terminalAuthoritativeMissingGitArtifacts(), input);
  }

  createTurnGitArtifact(input: CreateTurnGitArtifactInput): StoredTurnGitArtifact {
    return this.gitArtifactRepository.create(input);
  }

  completeTurnGitArtifact(
    turnId: string,
    input: CompleteTurnGitArtifactInput,
  ): StoredTurnGitArtifact {
    return this.gitArtifactRepository.complete(turnId, input);
  }

  turnGitArtifact(turnId: string): TurnGitArtifact | null {
    return this.gitArtifactRepository.get(turnId);
  }

  turnGitArtifactStorage(turnId: string): StoredTurnGitArtifact {
    return this.gitArtifactRepository.storage(turnId);
  }

  pendingTurnGitArtifacts(): StoredTurnGitArtifact[] {
    return this.gitArtifactRepository.pending();
  }

  turnGitArtifactRevision(): string {
    return this.gitArtifactRepository.revision();
  }

  expireTurnGitPatch(digest: string): void {
    this.gitArtifactRepository.expirePatch(digest);
  }

  clearTurnGitArtifactRefs(
    updates: readonly import("./persistence/types").ArtifactRefClearUpdate[],
    updatedAt?: string,
  ): number {
    return this.gitArtifactRepository.clearRefs(updates, updatedAt);
  }

  retainedTurnGitArtifactRefsForRetention(): import("./persistence/types").RetainedArtifactRefRecord[] { return this.gitArtifactRepository.retainedRefsForRetention(); }

  markCheckpointsExpired(
    checkpointIds: readonly string[],
    expiredAt?: string,
  ): number {
    return this.executionLedgerRepository.markCheckpointsExpired(checkpointIds, expiredAt);
  }

  activeCheckpointsForRetention(): import("./persistence/types").RetainedCheckpointRecord[] { return this.executionLedgerRepository.activeCheckpointsForRetention(); }
  checkpointExpirationRevision(): string { return this.executionLedgerRepository.checkpointExpirationRevision(); }

  updateAgentTurnLifecycle(turnId: string, update: AgentTurnLifecycleUpdate): AgentTurn {
    return this.orchestration.lifecycle(turnId, () => this.turnLedgerRepository.updateLifecycle(turnId, update));
  }

  updateAgentTurnLifecycleIfCurrent(turnId: string, observer: AttemptObserver, update: AgentTurnLifecycleUpdate) {
    return this.orchestration.lifecycleIfCurrent(turnId, observer, () => this.turnLedgerRepository.updateLifecycle(turnId, update));
  }

  settleAgentTurn(
    turnId: string,
    update: AgentTurnSettlementUpdate,
  ): AgentTurnSettlementResult {
    // Filled by the settlement below before coverage is computed in the same transaction: only a follow-up that
    // a queue row now names stays out of the run's coverage, so one that could not be queued is never hidden.
    const queuedUnread: string[] = [];
    let providerStopNotice: AgentActivity | undefined;
    const result = this.orchestration.lifecycle(turnId, () => {
      const settled = settleProjectedAgentTurn(this.database, this, update.projection,
        () => this.turnLedgerRepository.settle(turnId, update));
      // Same transaction: a follow-up the provider never read is queued by reference, never lost.
      if (settled.settled && update.unreadFollowUpMessageIds?.length) {
        const turn = this.agentTurn(turnId);
        queuedUnread.push(...this.queuedMessages.requeueUnreadFollowUps(this.conversation(turn.conversationId), turnId,
          update.unreadFollowUpMessageIds));
      }
      return settled;
    }, update.providerDelivery, update.providerFailureCode, queuedUnread, update.providerStopReason, (settled) => {
      if (settled.settled && update.providerStopReason) providerStopNotice = this.writeProviderStopNotice(turnId);
    });
    // Orchestration settlement may drop the restored-history record of a turn its provider never accepted.
    return result.settled ? { ...result, turn: this.agentTurn(turnId), ...(providerStopNotice ? { providerStopNotice } : {}) }
      : result;
  }

  /**
   * The "Stopped by the provider" notice of the reason the turn's run just recorded, written in the settlement's
   * transaction after the run's projection accepted the reason, so a reason and its notice commit together. The
   * insert runs in a savepoint: an ordinary statement failure loses only the notice, never the settlement. A failure
   * that ended the whole transaction (a full disk, an I/O error, a trigger's rollback) is rethrown as it was, so
   * the settlement fails with its real cause and nothing is written outside a transaction.
   */
  private writeProviderStopNotice(turnId: string): AgentActivity | undefined {
    try {
      const reason = this.orchestration.recordedProviderStopReason(turnId);
      if (!reason) return undefined;
      const turn = this.agentTurn(turnId);
      return this.database.transaction(() => this.executionLedgerRepository.addActivity({
        conversationId: turn.conversationId, runId: turn.runId, turnId, kind: "status",
        title: PROVIDER_STOP_NOTICE_TITLE, detail: reason, status: "completed",
      }))();
    } catch (error) {
      if (!this.database.inTransaction) throw error;
      console.warn("The provider stop notice could not be written.", error instanceof Error ? error.name : "unknown error");
      return undefined;
    }
  }

  settleConversation(conversationId: string, settled: boolean): Conversation {
    return this.conversationRepository.settle(conversationId, settled);
  }

  restoreSettledConversations(states: readonly SettledConversationState[]): void {
    this.conversationRepository.restoreSettled(states);
  }

  archiveConversation(conversationId: string, archived: boolean): void {
    this.conversationRepository.archive(conversationId, archived);
  }

  subagentSubtreeIds(conversationId: string): string[] {
    return this.conversationRepository.subagentSubtreeIds(conversationId);
  }

  orphanedSubagentIds(): string[] {
    return this.conversationRepository.orphanedSubagentIds();
  }

  deleteConversation(conversationId: string, recoveryRecords: readonly { turnId: string; runId: string }[] = []): void {
    if (this.conversationWorktrees.setup.blocksRemoval(conversationId)) {
      throw new Error("Finish worktree setup or confirm process cleanup before deleting this chat.");
    }
    this.conversationRepository.delete(conversationId, recoveryRecords);
  }

  createMessage(
    conversationId: string,
    content: string,
    role: ChatMessage["role"] = "user",
    attachments: ChatAttachment[] = [],
    turnId: string | null = null,
    createdAt?: string,
    options?: CreateMessageOptions,
  ): ChatMessage {
    return this.transcriptRepository.createMessage(
      conversationId,
      content,
      role,
      attachments,
      turnId,
      createdAt,
      options,
    );
  }

  createAcknowledgedFollowUpMessage(
    conversationId: string, turnId: string, content: string, createdAt?: string,
    acknowledgedAt?: string, attachments: readonly ChatAttachment[] = [],
    queuedMessageId?: string, options: Pick<CreateMessageOptions, "watcherNote" | "delegatedCompletion"> = {},
  ): ChatMessage {
    return this.transcriptRepository.createAcknowledgedFollowUpMessage(
      conversationId, turnId, content, createdAt, acknowledgedAt, attachments, queuedMessageId, options,
    );
  }

  updateMessageContent(messageId: string, content: string): void { this.transcriptRepository.updateMessageContent(messageId, content); }

  appendMessageContent(messageId: string, delta: string): void {
    this.transcriptRepository.appendMessageContent(messageId, delta);
  }

  attachments(conversationId?: string): ChatAttachment[] { return [...this.transcriptRepository.attachments(conversationId), ...this.queuedMessages.attachments(conversationId)]; }
  referencedAttachmentIds(candidateIds: readonly string[]): Set<string> { return this.queuedMessages.referencedAttachmentIds(candidateIds, this.transcriptRepository.referencedAttachmentIds(candidateIds)); }
  evictableAttachmentIds(conversationIds?: ReadonlySet<string>): string[] { return this.queuedMessages.excludeQueuedAttachments(this.transcriptRepository.evictableAttachmentIds(conversationIds)); }
  attachmentConversationIds(attachmentIds: readonly string[], options?: { includeUnreadable?: boolean }): string[] { return this.transcriptRepository.attachmentConversationIds(attachmentIds, options); }
  messageSearchTarget(messageId: string): MessageSearchTarget | null { return this.transcriptRepository.messageSearchTarget(messageId); }
  assistantCitationTarget(messageId: string): MessageSearchTarget | null { return this.transcriptRepository.assistantCitationTarget(messageId); }
  indexMessageSearchBatch(budgetMs: number): MessageSearchIndexProgress { return indexMessageSearchBatch(this.database, { budgetMs }); }
  mergeMessageSearchIndex(budgetMs: number): boolean { return mergeMessageSearchIndex(this.database, { budgetMs }); }
  message(messageId: string): ChatMessage { return this.transcriptRepository.message(messageId); }
  continuationHistory(...input: Parameters<TranscriptRepository["continuationHistory"]>) { return this.transcriptRepository.continuationHistory(...input); }

  upsertAgentPlan(plan: AgentPlan): void {
    this.executionLedgerRepository.upsertAgentPlan(plan);
  }

  agentGoals(conversationId: string): AgentGoal[] {
    return this.agentWorkflowRepository.goals(conversationId);
  }

  upsertAgentGoal(goal: AgentGoal): AgentGoal {
    return this.agentWorkflowRepository.upsert(goal);
  }

  mergeNativeAgentGoal(
    goal: AgentGoal,
    authoritativeMutation = false,
  ): NativeAgentGoalMergeResult {
    return this.agentWorkflowRepository.mergeNative(
      goal,
      authoritativeMutation,
    );
  }

  clearAgentGoal(
    conversationId: string,
    source: AgentGoal["source"],
    tombstoneAt?: string,
    providerSessionId?: string,
  ): boolean {
    return this.agentWorkflowRepository.clear(
      conversationId,
      source,
      tombstoneAt,
      providerSessionId,
    );
  }

  addActivity(
    activity: Omit<AgentActivity, "id" | "createdAt" | "turnId"> & {
      turnId?: string | null;
      createdAt?: string;
    },
  ): AgentActivity {
    return this.executionLedgerRepository.addActivity(activity);
  }

  updateActivity(
    id: string,
    update: Partial<Pick<AgentActivity, "title" | "detail" | "status">>,
  ): AgentActivity {
    return this.executionLedgerRepository.updateActivity(id, update);
  }

  subagentTrace(traceId: string): SubagentTrace {
    return this.executionLedgerRepository.subagentTrace(traceId);
  }

  acknowledgeSubagentStop(
    traceId: string,
    updatedAt = new Date().toISOString(),
  ): UpsertSubagentTraceResult | null {
    return this.executionLedgerRepository.acknowledgeSubagentStop(traceId, updatedAt);
  }

  requestSubagentStop(traceId: string, updatedAt?: string): UpsertSubagentTraceResult | null {
    return this.executionLedgerRepository.requestSubagentStop(traceId, updatedAt);
  }

  backgroundTasks(conversationId: string, before: BackgroundTaskCursor | null): BackgroundTasksResult {
    this.conversation(conversationId);
    return backgroundTasks(this.database, conversationId, before);
  }

  upsertSubagentTrace(
    input: UpsertSubagentTraceInput,
  ): UpsertSubagentTraceResult | null {
    return this.executionLedgerRepository.upsertSubagentTrace(input);
  }

  settleLiveSubagents(
    turnId: string,
    status: Extract<SubagentTraceStatus, "cancelled" | "lost">,
    updatedAt = new Date().toISOString(),
    providerCleanupUnconfirmed = false,
  ): SubagentTrace[] {
    return this.executionLedgerRepository.settleLiveSubagents(turnId, status, updatedAt, providerCleanupUnconfirmed);
  }

  createReasoning(
    conversationId: string,
    runId: string,
    turnId: string | null = null,
  ): AgentReasoning {
    return this.executionLedgerRepository.createReasoning(
      conversationId,
      runId,
      turnId,
    );
  }

  updateReasoning(
    id: string,
    update: Partial<Pick<AgentReasoning, "content" | "status">>,
  ): AgentReasoning {
    return this.executionLedgerRepository.updateReasoning(id, update);
  }

  appendReasoningContent(id: string, delta: string): void {
    this.executionLedgerRepository.appendReasoningContent(id, delta);
  }

  upsertUsage(
    usage: Omit<ThreadUsageSnapshot, "updatedAt" | "turnId"> & {
      turnId?: string | null;
    },
  ): ThreadUsageSnapshot {
    return this.executionLedgerRepository.upsertUsage(usage);
  }

  usageForConversation(conversationId: string): ThreadUsageSnapshot | null {
    return this.executionLedgerRepository.usageForConversation(conversationId);
  }
  usageDashboard(range: UsageDashboardRange, pricing?: UsagePricing) { return this.turnLedgerRepository.usageDashboard(range, pricing); }
  dailyWork(range: DailyWorkRange) { return this.turnLedgerRepository.dailyWork(range); }
  checkpointCount(conversationId: string): number { return this.executionLedgerRepository.checkpointCount(conversationId); }

  addCheckpoint(
    input: Omit<CheckpointSummary, "id" | "createdAt" | "turnId"> & {
      turnId?: string | null;
    },
  ): CheckpointSummary {
    return this.executionLedgerRepository.addCheckpoint(input);
  }

  associateCheckpointWithTurn(
    checkpointId: string,
    conversationId: string,
    runId: string,
    turnId: string,
  ): CheckpointSummary {
    return this.executionLedgerRepository.associateCheckpointWithTurn(
      checkpointId,
      conversationId,
      runId,
      turnId,
    );
  }

  upsertReviewSummary(summary: DiffReviewSummary): DiffReviewSummary { return this.reviewRepository.upsertSummary(summary); }
  setReviewState(input: Omit<DiffReviewState, "stale" | "updatedAt">): DiffReviewState { return this.reviewRepository.setState(input); }
  createReviewNote(input: Omit<DiffReviewNote, "id" | "stale" | "createdAt" | "updatedAt">): DiffReviewNote { return this.reviewRepository.createNote(input); }
  updateReviewNote(conversationId: string, noteId: string, body: string): DiffReviewNote { return this.reviewRepository.updateNote(conversationId, noteId, body); }
  deleteReviewNote(conversationId: string, noteId: string): void { this.reviewRepository.deleteNote(conversationId, noteId); }
  reviewNotesFor(conversationId: string, repositoryPath?: string, targetPath?: string): DiffReviewNote[] {
    return this.reviewRepository.notesFor(conversationId, repositoryPath, targetPath);
  }
  reconcileReviewTargets(
    conversationId: string,
    repositoryPath: string,
    targetPath: string | undefined,
    targets: { files: Readonly<Record<string, string>>; hunks: Readonly<Record<string, string>>; notes: Readonly<Record<string, string | null>> },
  ): boolean {
    return this.reviewRepository.reconcileTargets(conversationId, repositoryPath, targetPath, targets);
  }
  readIssueReport(): unknown {
    const row = this.database.prepare("SELECT report_json FROM issue_report_draft WHERE singleton = 1").get() as { report_json: string } | undefined;
    return row ? JSON.parse(row.report_json) : null;
  }
  saveIssueReport(report: import("../shared/issue-report").IssueReport): void { this.database.prepare("INSERT INTO issue_report_draft (singleton, report_json) VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET report_json = excluded.report_json").run(JSON.stringify(report)); }
  createWorkspaceRun(input: Parameters<WorkspaceRunRepository["create"]>[0]): WorkspaceRun { return this.workspaceRunRepository.create(input); }
  updateWorkspaceRun(id: string, update: Partial<Pick<WorkspaceRun, "label" | "detail" | "status" | "port" | "finishedAt">>): WorkspaceRun { return this.workspaceRunRepository.update(id, update); }
  workspaceRun(id: string): WorkspaceRun { return this.workspaceRunRepository.get(id); }
  workspaceRunsForConversation(conversationId: string): WorkspaceRun[] { return this.workspaceRunRepository.forConversation(conversationId); }
  findWorkspaceRun(id: string): WorkspaceRun | null { return this.workspaceRunRepository.find(id); }
  hasRecordedActiveWorkspaceRun(excludeAgentRuns = false): boolean { return this.workspaceRunRepository.hasActive(excludeAgentRuns); }
  hasRecordedActiveWorkspaceRunForProject(projectId: string): boolean { return this.workspaceRunRepository.hasActiveForProject(projectId); }
  hasRecordedActiveWorkspaceRunForConversation(conversationId: string): boolean { return this.workspaceRunRepository.hasActiveForConversation(conversationId); }
  hasActiveWorkspaceRunForConversation(conversationId: string): boolean { return this.conversationWork.hasConversation(conversationId) || this.hasRecordedActiveWorkspaceRunForConversation(conversationId); }
  markWorkspaceRunSeen(id: string): WorkspaceRun { return this.workspaceRunRepository.markSeen(id); }
  acknowledgeWorkspaceRun(id: string): WorkspaceRun { return this.workspaceRunRepository.acknowledge(id); }
  dismissWorkspaceRun(id: string): void { this.workspaceRunRepository.dismiss(id); }
  checkpoint(checkpointId: string): CheckpointSummary { return this.executionLedgerRepository.checkpoint(checkpointId); }
  listModelBackendProfiles(): StoredModelBackendProfile[] { return this.backendProfileRepository.listProfiles(); }
  modelBackendProfile(profileId: string): StoredModelBackendProfile { return this.backendProfileRepository.profile(profileId); }
  saveModelBackendProfile(profileInput: PersistedModelBackendProfile): StoredModelBackendProfile { return this.backendProfileRepository.saveProfile(profileInput); }
  reconcileModelBackendCredentialGeneration(profileId: string, credentialGeneration: string | null, renewalRequestedAt?: string): StoredModelBackendProfile {
    return this.backendProfileRepository.reconcileCredentialGeneration(profileId, credentialGeneration, renewalRequestedAt);
  }
  recordModelBackendKeyCheck(profileId: string, keyCheck: BackendKeyCheck): StoredModelBackendProfile { return this.backendProfileRepository.recordKeyCheck(profileId, keyCheck); }
  recordModelBackendProbe(profileId: string, resultInput: BackendCompatibilityProbeResult): StoredModelBackendProfile { return this.backendProfileRepository.recordProbe(profileId, resultInput); }
  deleteModelBackendProfile(profileId: string): void { this.backendProfileRepository.deleteProfile(profileId); }
  listModelBackendDefaults(): ModelBackendDefault[] { return this.backendProfileRepository.listDefaults(); }
  saveModelBackendDefault(projectId: string | null, selectionInput: ModelSelection): ModelBackendDefault { return this.backendProfileRepository.saveDefault(projectId, selectionInput); }
  clearModelBackendDefault(projectId: string | null): void { this.backendProfileRepository.clearDefault(projectId); }
  updateSettingsClearingGlobalDefault(update: AppSettingsUpdate): void {
    this.database.transaction(() => {
      this.settingsRepository.update(update);
      this.backendProfileRepository.clearDefault(null);
    })();
  }
  settings(): AppSettings { return this.settingsRepository.settings(); }
  updateSettings(update: AppSettingsUpdate): void { this.settingsRepository.update(update); }
  appSettings(): AppSettings { return this.settingsRepository.settings(); }
  project(projectId: string): Project { return this.projectRepository.get(projectId); }
  conversation(conversationId: string): Conversation { return this.conversationRepository.get(conversationId); }
  projectPath(projectId: string): string { return this.projectRepository.path(projectId); }
  conversationPath(conversationId: string): string { return this.conversationRepository.path(conversationId); }
  private requireProject(projectId: string): ProjectRow { return requireRow(this.database, "projects", projectId, "Project not found."); }
  private requireConversation(conversationId: string): ConversationRow { return requireRow(this.database, "conversations", conversationId, "Conversation not found."); }
  private requireAgentTurn(turnId: string): AgentTurnRow { return requireRow(this.database, "agent_turns", turnId, "Agent turn not found."); }
  recoverInterruptedRuns(): void {
    this.orchestration.recover(() => {
      this.recoveryRepository.recoverInterruptedRuns();
      this.reviewTeams.recoverInterrupted();
    });
  }
}
