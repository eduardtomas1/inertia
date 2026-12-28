import { join } from "node:path";

import type { AppSnapshot, ProviderInfo } from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import { githubIssuePublisher } from "../../git/github-issue-report";
import type { PrivateConnectTranscriptCache } from "../../private-connect/transcript-cache";
import type { ProviderMaintenanceController } from "../../provider/maintenance-controller";
import type { ProviderMetadata } from "../../provider/metadata";
import type { ProviderManager } from "../../providers";
import { publicRuntimeError } from "../../runtime-errors";
import type { RuntimeOptions } from "../../runtime-types";
import type { AgentThreadRuntime } from "../agent-thread-runtime";
import type { AgentWorkflowController } from "../agent-workflow-controller";
import type { DuoLaunchCoordinator } from "../duo/duo-launch-coordinator";
import { rollbackConversationHistory } from "../history-rollback-service";
import { createManualUsageRefresh, type ProviderUsageRefreshDependencies } from "../provider-usage-refresh";
import type { createQueuedMessageRuntime } from "../queued-message-runtime";
import type { TurnController } from "../turns/turn-controller";
import { UsagePriceList, usagePriceListUrl } from "../../usage/price-list-service";
import type { WatcherRuntime } from "../watcher/watcher-runtime";
import { createAgentWorkflowCommandHandler } from "./agent-workflow-commands";
import { createCliConversationCommandHandler } from "./cli-conversation-commands";
import type { RuntimeCommandHandler } from "./command-router";
import { createConversationCommandHandler, type ConversationCommandDependencies } from "./conversation-commands";
import { createConversationGroupCommandHandler } from "./conversation-group-commands";
import { createConversationSelectionCommandHandler } from "./conversation-selection-commands";
import { createConversationCompactionCommandHandler, type ConversationCompactionCommandDependencies } from "./conversation-compaction-commands";
import { createCustomAgentCommandHandler } from "./custom-agent-commands";
import { createProjectProfileCommandHandler } from "./project-profile-commands";
import { createCursorSdkLoginCommandHandler } from "./cursor-sdk-login-commands";
import { createDelegationCommandHandler } from "./delegation-commands";
import { createObservedChildCommandHandler } from "./observed-child-commands";
import type { DelegationRuntime } from "../delegation/delegation-runtime";
import { createDiffReviewCommandHandler } from "./diff-review-commands";
import { createDuoCommandHandler } from "./duo-commands";
import { createIsolatedReviewCommandHandler } from "./isolated-review-commands";
import { createReviewTeamCommandHandler } from "./review-team-commands";
import { createIssueReportCommandHandler } from "./issue-report-commands";
import { createProjectWorkspaceCommandHandler, type ProjectWorkspaceCommandDependencies } from "./project-workspace-commands";
import { createProviderCommandHandler } from "./provider-commands";
import { createReadCommandHandlers } from "./read-commands";
import { createSettingsBackendCommandHandler } from "./settings-backend-commands";
import { createSourceControlCommandHandler } from "./source-control-commands";
import { createTodoCommandHandler } from "./todo-commands";
import { createLibraryCommandHandler } from "./library-commands";
import { createSecretRequestCommandHandler } from "./secret-request-commands";
import { createWorktreeCommandHandler } from "./worktree-commands";
import { createWorktreeSetupCommandHandler } from "./worktree-setup-commands";
import { createTerminalLinkCommandHandler } from "./terminal-link-commands";
import { createScheduledTaskCommandHandler } from "./scheduled-task-commands";
import type { ScheduledTaskService } from "../scheduled-tasks/scheduled-task-service";
import type { TurnInteractionCommandDependencies } from "./turn-interaction-commands";
import { createErpBuildCommandHandler, type ErpBuildCommandDependencies } from "./erp-build-commands";

type IsolatedReviewDependencies = Parameters<typeof createIsolatedReviewCommandHandler>[0];
type ReadDependencies = Parameters<typeof createReadCommandHandlers>[0];
type CursorSdkLoginDependencies = Parameters<typeof createCursorSdkLoginCommandHandler>[0];

interface RuntimeCommandHandlerServices {
  pullRequestFollows: import("../pull-request-follows").PullRequestFollows;
  store: RuntimeStore;
  providers: ProviderManager;
  turns: TurnController;
  enableProviders: boolean;
  lifetimeSignal: AbortSignal;
  dataDirectory: string;
  databasePath: string;
  defaultWorkspacePath: RuntimeOptions["defaultWorkspacePath"];
  issueEvidence: RuntimeOptions["issueEvidence"];
  reviewSummaryTimeoutMs: IsolatedReviewDependencies["reviewSummaryTimeoutMs"];
  send: ConversationCommandDependencies["send"];
  broadcast: TurnInteractionCommandDependencies["broadcast"];
  broadcastSnapshot(): void;
  flushSnapshot(): void;
  currentSnapshot(): AppSnapshot;
  providerInfo(): readonly ProviderInfo[];
  trackRuntimeOperation: CursorSdkLoginDependencies["track"];
  reportIncident: NonNullable<ConversationCommandDependencies["reportIncident"]>;
  backendProfileController: ConversationCommandDependencies["backendProfileController"];
  providerTerminalResumes: ConversationCommandDependencies["providerTerminalResumes"];
  providerMaintenance: ProviderMaintenanceController;
  terminals: ProjectWorkspaceCommandDependencies["terminals"];
  refreshProviderInfo: Parameters<typeof createProviderCommandHandler>[0]["refreshProviderInfo"];
  providerUsage: ProviderUsageRefreshDependencies<ProviderMetadata>;
  runtimeSync: ConversationCommandDependencies["runtimeSync"];
  canStopWorkspaceRun: ReadDependencies["canStopWorkspaceRun"];
  passiveWorkStarted?: Promise<void>;
  conversationAttachments: ConversationCommandDependencies["conversationAttachments"];
  workspaceRuns: ConversationCommandDependencies["workspaceRuns"];
  isolatedRuns: IsolatedReviewDependencies["isolatedRuns"];
  deletedConversationIds: Set<string>;
  rememberDeletedConversation(conversationId: string): void;
  privateConnectTranscriptCache: PrivateConnectTranscriptCache;
  compactionDependencies: ConversationCompactionCommandDependencies;
  turnGitArtifacts: Parameters<typeof createSourceControlCommandHandler>[0]["turnGitArtifacts"];
  secureFiles: ProjectWorkspaceCommandDependencies["secureFiles"];
  secureFileAuthorities: ProjectWorkspaceCommandDependencies["secureFileAuthorities"];
  workspacePath: ProjectWorkspaceCommandDependencies["workspacePath"];
  duoLaunches: DuoLaunchCoordinator;
  visibleDuoLaunchIds: Parameters<typeof createDuoCommandHandler>[0]["visibleLaunchIds"];
  watchers: WatcherRuntime;
  agentThreads: AgentThreadRuntime;
  agentWorkflows: AgentWorkflowController;
  delegation: DelegationRuntime;
  scheduledTasks: ScheduledTaskService;
  queuedMessages: ReturnType<typeof createQueuedMessageRuntime>;
  usageHandlers: readonly RuntimeCommandHandler[];
  turnInteraction: TurnInteractionCommandDependencies;
  erpBuildPolicies: ErpBuildCommandDependencies["erpBuildPolicies"];
}

export function createRuntimeCommandHandlers(services: RuntimeCommandHandlerServices): RuntimeCommandHandler[] {
  const {
    store, providers, turns, enableProviders, lifetimeSignal, dataDirectory, send, broadcast, broadcastSnapshot,
    flushSnapshot, providerTerminalResumes, backendProfileController, workspaceRuns, isolatedRuns, secureFiles,
    secureFileAuthorities, workspacePath, providerMaintenance, refreshProviderInfo, conversationAttachments,
  } = services;
  const forgetRemoteTranscript = (conversationId: string): void =>
    services.privateConnectTranscriptCache.invalidateConversation(conversationId);
  return [
    createCursorSdkLoginCommandHandler({
      enabled: enableProviders,
      signal: lifetimeSignal,
      login: (onUrl, signal) => providers.loginCursorSdk(onUrl, signal),
      status: (signal) => providers.cursorSdkStatus(signal),
      models: (signal) => providers.cursorSdkModels(signal),
      track: services.trackRuntimeOperation,
      send,
    }),
    createCliConversationCommandHandler({
      store, providers, signal: lifetimeSignal, broadcastSnapshot: flushSnapshot, send,
      secretValues: () => services.agentThreads.secrets.output.values(),
    }),
    services.queuedMessages.handler,
    ...services.usageHandlers,
    createIssueReportCommandHandler({
      store,
      evidence: services.issueEvidence,
      snapshot: services.currentSnapshot,
      providerInfo: services.providerInfo,
      publisher: githubIssuePublisher(dataDirectory, lifetimeSignal),
      send,
    }),
    createDuoCommandHandler({
      coordinator: services.duoLaunches,
      visibleLaunchIds: services.visibleDuoLaunchIds,
      broadcastSnapshot: flushSnapshot,
      send,
    }),
    services.watchers.handler,
    createDelegationCommandHandler({ delegation: services.delegation.service, send, broadcastSnapshot: flushSnapshot }),
    createObservedChildCommandHandler({ observedChildren: store.observedChildren, send,
      activeTurn: (conversationId) => turns.activeIdentity(conversationId) }),
    createTodoCommandHandler({ ...services.turnInteraction, creation: services.agentThreads.creation, broadcastSnapshot: flushSnapshot }),
    createCustomAgentCommandHandler({ store }),
    createConversationGroupCommandHandler({ store, send, broadcastSnapshot: flushSnapshot }),
    createConversationSelectionCommandHandler({ store, providerTerminalResumes, send, broadcastSnapshot: flushSnapshot }),
    createProjectProfileCommandHandler({ store }),
    createLibraryCommandHandler({ store, broadcast, send }),
    createSecretRequestCommandHandler({ service: () => services.agentThreads.secrets, send }),
    createAgentWorkflowCommandHandler({
      workflows: services.agentWorkflows,
      providerTerminalResumes,
      conversationWork: store.conversationWork,
      broadcast,
      send,
    }),
    createProviderCommandHandler({
      providers,
      providerMaintenance,
      terminals: services.terminals,
      defaultWorkspacePath: services.defaultWorkspacePath,
      refreshProviderInfo,
      refreshProviderUsage: createManualUsageRefresh(services.providerUsage),
      send,
    }),
    ...createReadCommandHandlers({
      store,
      send,
      databasePath: services.databasePath,
      priceList: new UsagePriceList({
        cachePath: join(dataDirectory, "usage-price-list.json"),
        signal: lifetimeSignal,
        url: usagePriceListUrl(process.env),
      }),
      lifetimeSignal,
      reveal: (target, citation) => services.runtimeSync.focusDetachedMessage(target, citation),
      canStopWorkspaceRun: services.canStopWorkspaceRun,
    }),
    createConversationCommandHandler({
      store,
      restrictDesktopAccess: (conversationId) => services.agentThreads.manager.restrictDesktopAccess(conversationId),
      conversationAttachments,
      providers,
      backendProfileController,
      workspaceRuns,
      providerTerminalResumes,
      duoLaunches: services.duoLaunches,
      watchers: services.watchers,
      nativeGoalReads: services.agentWorkflows.nativeGoalReads,
      runtimeSync: services.runtimeSync,
      deletedConversationIds: services.deletedConversationIds,
      dataDirectory,
      rememberDeletedConversation: services.rememberDeletedConversation,
      forgetRemoteTranscript,
      broadcastSnapshot: flushSnapshot,
      publicError: publicRuntimeError,
      send,
      creation: services.agentThreads.creation,
      contextRequests: services.agentThreads.contextRequests,
      agentSecrets: services.agentThreads.secrets,
      reportIncident: services.reportIncident,
      ...(services.passiveWorkStarted ? { orphanSweepAfter: services.passiveWorkStarted } : {}),
      decorateDelegation: (delegation) => services.delegation.service.decorateDetail(delegation),
      turns,
      isolatedRuns,
      onConversationDeleted: (conversationId, projectId) => services.scheduledTasks.onConversationDeleted(conversationId, projectId),
      rollbackHistory: enableProviders
        ? (input) => rollbackConversationHistory({ store, providers, turns, providerTerminalResumes, terminals: services.terminals }, input, lifetimeSignal)
        : undefined,
    }),
    createWorktreeSetupCommandHandler(services.agentThreads.creation.setup,
      (id) => services.queuedMessages.onWorktreeSetupRetried(id), send),
    createWorktreeCommandHandler({
      store, workspaceRuns, providerTerminalResumes, nativeGoalReads: services.agentWorkflows.nativeGoalReads,
      dataDirectory, broadcastSnapshot: flushSnapshot, send,
    }),
    services.queuedMessages.turnInteractionHandler,
    createConversationCompactionCommandHandler(services.compactionDependencies),
    createSourceControlCommandHandler({
      pullRequestFollows: services.pullRequestFollows,
      store,
      workspaceRuns,
      turnGitArtifacts: services.turnGitArtifacts,
      secureFiles,
      secureFileAuthorities,
      workspacePath,
      broadcastSnapshot,
      send,
    }),
    createDiffReviewCommandHandler({ store, workspaceRuns, secureFiles, secureFileAuthorities, workspacePath, broadcastSnapshot, send }),
    createReviewTeamCommandHandler({
      store, providers, turns, enableProviders, lifetimeSignal, isolatedRuns, backendProfileController,
      refreshProviderAccount: services.refreshProviderInfo,
      providerInfo: services.providerInfo, secureFiles, secureFileAuthorities, workspacePath, send,
    }),
    createIsolatedReviewCommandHandler({
      store,
      backendProfileController,
      turns,
      isolatedRuns,
      secureFiles,
      dataDirectory,
      enableProviders,
      reviewSummaryTimeoutMs: services.reviewSummaryTimeoutMs,
      providerInfo: services.providerInfo,
      publicError: publicRuntimeError,
      broadcastSnapshot,
      send,
    }),
    createErpBuildCommandHandler({ store, erpBuildPolicies: services.erpBuildPolicies, send }),
    createSettingsBackendCommandHandler({
      store,
      turns,
      conversationAttachments,
      providers,
      backendProfileController,
      defaultWorkspacePath: services.defaultWorkspacePath,
      providerMaintenanceBlocked: (providerId) => providerMaintenance.hasBlockingAuthority(providerId),
      refreshProviderInfo,
      broadcastSnapshot,
      send,
      automaticWakesTurnedOff: (trigger) => services.delegation.automaticWakesTurnedOff(trigger),
    }),
    createProjectWorkspaceCommandHandler({
      store,
      conversationAttachments,
      dataDirectory,
      workspaceRuns,
      turns,
      providers,
      providerTerminalResumes,
      duoLaunches: services.duoLaunches,
      watchers: services.watchers,
      terminals: services.terminals,
      agentSecrets: services.agentThreads.secrets,
      revokeDesktopAccess: (projectId) => services.agentThreads.manager.revokeDesktopAccess(projectId),
      secureFiles,
      secureFileAuthorities,
      workspacePath,
      rememberDeletedConversation: services.rememberDeletedConversation,
      forgetRemoteTranscript,
      broadcastSnapshot,
      reportTerminalProviderResumeRejection: (diagnostic) => {
        console.warn("Terminal provider resume rejected.", diagnostic);
      },
      reportIncident: services.reportIncident,
      send,
    }),
    createTerminalLinkCommandHandler({ workspacePath, send }),
    createScheduledTaskCommandHandler({ scheduledTasks: services.scheduledTasks, send }),
  ];
}
