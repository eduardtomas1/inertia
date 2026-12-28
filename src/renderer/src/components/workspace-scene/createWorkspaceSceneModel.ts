import type { ArchivedConversationsLoader, ConversationBackgroundTasksLoader } from "../../hooks/useAppRuntimeActions";
import type { DraftSkillsProjection } from "../../hooks/useDraftSkills";
import type { ProviderCommandsLoader } from "../../hooks/useAgentWorkflows";
import type { LimitResetCommandRunner } from "../composer/limitResetClient";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentGoalSource,
  AgentGoalStatus,
  AgentWorkflowState,
  AgentInputRequest,
  AppSettings,
  ChatAttachment,
  ConversationCompactAndSendResult,
  CheckpointSummary,
  Conversation,
  ConversationLatestTurnSummary,
  GitStatusSnapshot,
  Project,
  ProviderId,
  ProviderMaintenanceProviderId,
  ServerEvent,
  SubagentTrace,
  TurnRequestContext,
} from "@shared/contracts";
import {
  visibleWorkspaceConversation,
  type ConversationWorkspaceOptions,
} from "./conversationWorkspaceOptions";
import { reviewTeamContext, worktreeSetupTarget } from "./sceneConversationState";

import type { PlanPanel } from "../PlanPanel";
import type { WorkspaceSceneProps } from "../WorkspaceScene";
import type { ConversationContextCommandRunner } from "../conversation-context/types";
import type { QueueCommandRunner } from "../composer/runtimeQueueClient";
import type { useActivityActions } from "../../hooks/useActivityActions";
import type { useAppUpdate } from "../../hooks/useAppUpdate";
import type { useBackendProfiles } from "../../hooks/useBackendProfiles";
import type { useConversationProjection } from "../../hooks/useConversationProjection";
import type { useDesktopTools } from "../../hooks/useDesktopTools";
import type { useInertiaConnection } from "../../hooks/useInertiaConnection";
import type { useProviderMaintenance } from "../../hooks/useProviderMaintenance";
import { EMPTY_STREAMING_AGENT_SOURCE } from "../../hooks/useStreamingAgentState";
import {
  TOOLS_DEFAULT_WIDTH,
  TOOLS_MIN_HEIGHT,
  type useWorkspaceLayout,
} from "../../hooks/useWorkspaceLayout";
import type { WorkspacePanelTab } from "../workspacePanelTypes";
import type { useWorkspaceTools } from "../../hooks/useWorkspaceTools";
import type { NewConversationLocation } from "../../lib/newConversation";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { settingsSaveActions } from "./settingsSaveActions";
import {
  canFollowUpSubagentTrace,
  canBackgroundSubagentTrace,
  canStopSubagentTrace,
} from "../../utils/subagentDisclosure";
import { activeBackgroundTaskCount } from "../../utils/backgroundTaskRuns";
import { buildWorkspaceSurfaceSummary } from "../../utils/environmentSummary";
import { resolveComposerRouteState } from "../../utils/composerRouteState";
import { requestTimelineFocus } from "../../utils/timelineFocus";
import { requestComposerPrefill } from "../../utils/composerPrefill";
import { latestPlanDocument } from "../../utils/terminalTurnProjection";
import {
  planImplementationMessage,
  reportedPlanStepCount,
  textPlanGate,
  visiblePlanSteps,
} from "../../utils/planFromText";
import type {
  TranscriptMessageSendAcceptance,
} from "../../utils/transcriptNavigation";
import {
  goalControlsBusy,
  goalExecutionStatus,
} from "../../utils/goalExecution";
import { usageQuotaSourceForSelection } from "../../utils/usageDisplay";
import { chatUsageModelNames } from "../../utils/usageWindowSelection";
import { contextCompactionControl } from "../../utils/contextCompactionControl";
import { compactOnReturnChatState } from "../../utils/compactOnReturn";
import { WORKSPACE_BOUND_SURFACES } from "../../utils/rightPanelSurfaces";
import { requestGitBlame } from "../../utils/gitHistoryCommands";
import type { SecretRequestCommandRunner } from "../../utils/response-timeline/secretRequests";
import type { SettingsTarget } from "../../lib/settingsTarget";

type Connection = ReturnType<typeof useInertiaConnection>;
const EMPTY_LIST: never[] = [];
/** Shown when no message box for the chat is open to receive a skill. */
const SKILL_INSERT_UNAVAILABLE = "Open this chat's message box to insert the skill.";

type ProviderMaintenance = ReturnType<typeof useProviderMaintenance>;
type ConversationProjection = ReturnType<typeof useConversationProjection>;
type WorkspaceLayout = ReturnType<typeof useWorkspaceLayout>;
type WorkspaceSceneLayout = Pick<
  WorkspaceLayout,
  | "activeTool"
  | "setActiveTool"
  | "terminalOpen"
  | "openTerminal"
  | "closeTerminal"
  | "stackedTools"
  | "toolsVisible"
  | "workspaceBodyRef"
  | "tools"
  | "panel"
  | "panelPresentation"
  | "openSurface"
  | "activateSurface"
  | "closeSurface"
  | "moveSurface"
  | "toggleWorkspaceTools"
  | "toggleMaximized"
>;

type WorkspaceTools = ReturnType<typeof useWorkspaceTools>;
type BackendProfileActions = ReturnType<typeof useBackendProfiles>;
type DesktopTools = ReturnType<typeof useDesktopTools>;
type ActivityActions = ReturnType<typeof useActivityActions>;
type AppUpdate = ReturnType<typeof useAppUpdate>;
type PlanSteps = ComponentProps<typeof PlanPanel>["steps"];

function planActionsAvailable(
  conversation: Pick<Conversation, "status"> | null,
): boolean {
  return Boolean(
    conversation
    && conversation.status !== "running"
    && conversation.status !== "needs-input",
  );
}

const unsavedChatQueueRunners = new WeakMap<QueueCommandRunner, QueueCommandRunner>();

function unsavedChatQueueRunner(run: QueueCommandRunner): QueueCommandRunner {
  let unsaved = unsavedChatQueueRunners.get(run);
  if (!unsaved) {
    unsaved = async (command) => command.type === "message.queue.get" && command.payload.id === undefined
      ? { kind: "message.queue", conversationId: command.payload.conversationId, entries: [], receipt: null }
      : await run(command);
    unsavedChatQueueRunners.set(run, unsaved);
  }
  return unsaved;
}

export function savedChatRunner<Runner>(
  run: Runner | undefined,
  draft: Pick<Conversation, "id"> | null,
  conversations: readonly Pick<Conversation, "id">[] | undefined,
): Runner | undefined {
  return !draft || conversations?.some(({ id }) => id === draft.id) ? run : undefined;
}

function providerCommandsLoader(
  actions: Pick<WorkspaceSceneActions, "listProviderCommands" | "previewProviderCommands">,
  draft: boolean,
): { onListProviderCommands?: ProviderCommandsLoader } {
  const load = draft ? actions.previewProviderCommands : actions.listProviderCommands;
  return load ? { onListProviderCommands: load } : {};
}

interface StableSceneCallbacks {
  setActionError: Dispatch<SetStateAction<string | null>>;
  stopSubagent: (trace: SubagentTrace) => Promise<void>;
  backgroundSubagent: (trace: SubagentTrace) => Promise<void>;
  openCustomAgentSettings: () => void;
  runSecretRequestCommand: SecretRequestCommandRunner;
}

const stableSceneCallbacks = new WeakMap<WorkspaceSceneActions, StableSceneCallbacks>();

export function workspaceSceneCallbacks(
  actions: WorkspaceSceneActions,
  setActionError: Dispatch<SetStateAction<string | null>>,
): StableSceneCallbacks {
  const cached = stableSceneCallbacks.get(actions);
  if (cached?.setActionError === setActionError) return cached;
  const created: StableSceneCallbacks = {
    setActionError,
    stopSubagent: async (trace) => {
      try {
        await actions.stopSubagent(trace);
      } catch (error) {
        setActionError(error instanceof Error
          ? error.message
          : "The delegated task could not be stopped.");
        throw error;
      }
    },
    backgroundSubagent: async (trace) => {
      try {
        await actions.backgroundSubagent?.(trace);
      } catch (error) {
        setActionError(error instanceof Error
          ? error.message
          : "The agent could not be moved to the background.");
        throw error;
      }
    },
    openCustomAgentSettings: () => actions.openSettings({ section: "custom-agents" }),
    runSecretRequestCommand: (key, command) => actions.run(key, command, { reportError: false, passive: true }),
  };
  stableSceneCallbacks.set(actions, created);
  return created;
}

export function chatQueueRunner(
  run: QueueCommandRunner | undefined,
  draft: Conversation | null,
  conversations: readonly Pick<Conversation, "id">[] | undefined,
): QueueCommandRunner | undefined {
  return savedChatRunner(run, draft, conversations) ?? (run && unsavedChatQueueRunner(run));
}

export function chatCheckoutBranch(
  gitStatus: Pick<GitStatusSnapshot, "isRepository" | "branch"> | null,
): string | null | undefined {
  return gitStatus?.isRepository ? gitStatus.branch : undefined;
}

export function visibleChatConversation(
  draft: Conversation | null,
  detail: Conversation | null,
  fallback: Conversation | null,
): Conversation | null {
  return draft ?? detail ?? fallback;
}

export function visibleChatProjection(
  conversation: Pick<Conversation, "id"> | null,
  projection: Pick<
    ConversationProjection,
    | "conversation"
    | "detail"
    | "history"
    | "streaming"
    | "terminalProjections"
    | "usage"
  >,
  detailLoading: boolean,
) {
  const projectionOwned = Boolean(
    conversation && projection.conversation?.id === conversation.id,
  );
  const detailOwned = Boolean(
    conversation && projection.detail?.conversation.id === conversation.id,
  );
  return {
    detailLoading: projectionOwned && detailLoading,
    streaming: projectionOwned
      ? projection.streaming
      : EMPTY_STREAMING_AGENT_SOURCE,
    terminalProjections: projectionOwned ? projection.terminalProjections : {},
    usage: projection.usage?.conversationId === conversation?.id
      ? projection.usage
      : null,
    contextPackets: detailOwned ? projection.detail?.contextPackets ?? [] : [],
    rolledBackTurnIds: detailOwned ? projection.detail?.rolledBackTurnIds : undefined,
    watcherWakes: detailOwned ? projection.detail?.watcherWakes : undefined,
    delegation: detailOwned ? projection.detail?.delegation : undefined,
    history: projectionOwned ? projection.history : undefined,
  };
}

export function visibleConversationLatestTurnSummary(
  persisted: Pick<Conversation, "id"> | null,
  visible: Pick<Conversation, "id"> | null,
  latestTurnSummary: ConversationLatestTurnSummary | null,
): ConversationLatestTurnSummary | null {
  return persisted?.id === visible?.id ? latestTurnSummary : null;
}

export interface WorkspaceSceneActions {
  importProject: () => Promise<void>;
  openConversation?: (conversationId: string) => boolean;
  selectGlobalChatProject?: (project: Project | null) => void;
  createConversation: (
    targetProject?: Project | null,
    location?: NewConversationLocation,
    options?: { draft?: string },
  ) => void;
  sendMessage: (
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<TranscriptMessageSendAcceptance | null>;
  compactConversation: (instruction?: string) => Promise<{
    message: string;
    instructionForwarded: boolean;
  }>;
  compactAndSendMessage?: (
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<ConversationCompactAndSendResult>;
  listSkills: (forceReload?: boolean) => Promise<void>;
  listProviderCommands?: ProviderCommandsLoader;
  previewProviderCommands?: ProviderCommandsLoader;
  setGoal: (input: {
    source: AgentGoalSource;
    objective?: string;
    status: AgentGoalStatus;
    tokenBudget?: number | null;
  }) => Promise<void>;
  clearGoal: (source: AgentGoalSource) => Promise<void>;
  respondToApproval: (
    request: AgentApprovalRequest,
    decision: AgentApprovalDecision,
  ) => Promise<void>;
  respondToInput: (
    request: AgentInputRequest,
    answers: Record<string, string[]>,
  ) => Promise<void>;
  updateConversation: (
    update: Partial<Pick<
      Conversation,
      | "providerId"
      | "modelSelection"
      | "model"
      | "reasoningEffort"
      | "interactionMode"
      | "accessMode"
    >>,
  ) => Promise<void>;
  updateSettings: (updates: Partial<AppSettings>) => Promise<void>;
  setUsageDisplayMode: (usageDisplayMode: AppSettings["usageDisplayMode"]) => void;
  clearPromptContext: () => void;
  chooseCodexBinary: () => Promise<void>;
  refreshProvider: (providerId?: ProviderId) => void;
  refreshUsage: (providerId: ProviderId) => Promise<void>;
  connectProvider: (providerId: ProviderId) => void;
  openProviderSetup: (providerId: ProviderId) => void;
  openBackendSetup: (profileId: string) => void;
  openSettings: (target?: SettingsTarget) => void;
  openProjectPath: (
    request: Parameters<typeof window.inertia.openProjectPath>[0],
  ) => void;
  revertCheckpoint: (checkpoint: CheckpointSummary) => void;
  openTurnDiff: (turnId: string, path?: string) => void;
  compareTurnArtifacts: (
    earlierTurnId: string,
    laterTurnId: string,
  ) => void;
  followUpSubagent: (trace: SubagentTrace) => void;
  stopSubagent: (trace: SubagentTrace) => Promise<void>;
  backgroundSubagent?: (trace: SubagentTrace) => Promise<void>;
  stopAgent: () => Promise<void>;
  run: (key: string, command: CommandWithoutId, options?: { reportError?: boolean; passive?: boolean }) => Promise<ServerEvent>;
  runConversationContextCommand?: ConversationContextCommandRunner;
  runQueueCommand?: QueueCommandRunner;
  runLimitResetCommand?: LimitResetCommandRunner;
  loadBackgroundTasks?: ConversationBackgroundTasksLoader;
  loadArchivedConversations?: ArchivedConversationsLoader;
}

export interface WorkspaceSceneModelInput {
  view: "workspace" | "settings";
  settingsTarget: SettingsTarget | null;
  onSettingsNavigate?: (target: SettingsTarget | null) => void;
  settings: AppSettings;
  busyAction: string | null;
  project: Project | null;
  draftConversation: Conversation | null;
  draftSkills?: DraftSkillsProjection;
  globalChatActive: boolean;
  detached?: boolean;
  workspaceToolsUnavailable: boolean;
  connection: Connection;
  providerMaintenance: ProviderMaintenance;
  projection: ConversationProjection;
  layout: WorkspaceSceneLayout;
  workspaceTools: WorkspaceTools;
  backendProfileActions: BackendProfileActions;
  desktopTools: DesktopTools;
  activityActions: ActivityActions;
  appUpdate: AppUpdate;
  planSteps: PlanSteps;
  workflow: {
    state: AgentWorkflowState | null;
    loading: boolean;
    mutating: boolean;
    error: string | null;
    refresh: (providerRefresh?: boolean) => Promise<void>;
  };
  detailLoading: boolean;
  selectedMaintenanceStatus: WorkspaceSceneProps["chat"]["maintenanceStatus"];
  selectedMaintenanceOperation: WorkspaceSceneProps["chat"]["maintenanceOperation"];
  workspaceOptions: ConversationWorkspaceOptions;
  actions: WorkspaceSceneActions;
  setActionError: Dispatch<SetStateAction<string | null>>;
  setLatestContentVisible: Dispatch<SetStateAction<boolean>>;
}

/** Each chat, and each unsaved draft, keeps its own Unified or Split choice. */
export function diffLayoutScopeFor(
  projectId: string,
  persistedConversationId: string | null,
  draftConversationId: string | null,
): string {
  return `${projectId}:${persistedConversationId ?? (draftConversationId ? `draft:${draftConversationId}` : "draft")}`;
}

/** A new chat for a plan opens in the same checkout as the chat that made it. */
export function planImplementationLocation(
  conversation: Pick<Conversation, "worktreePath" | "branch"> | null,
  currentBranch: string | null,
): NewConversationLocation {
  return conversation?.worktreePath
    ? { kind: "worktree", branch: currentBranch ?? conversation.branch, path: conversation.worktreePath }
    : { kind: "defaults" };
}

export function runtimeConversationReference(
  conversation: Pick<Conversation, "id"> | null,
): { conversationId?: string } {
  return conversation ? { conversationId: conversation.id } : {};
}

export function createWorkspaceSceneModel({
  view,
  settingsTarget,
  onSettingsNavigate,
  settings,
  busyAction,
  project,
  draftConversation,
  draftSkills,
  globalChatActive,
  detached = false,
  workspaceToolsUnavailable,
  connection,
  providerMaintenance,
  projection,
  layout,
  workspaceTools,
  backendProfileActions,
  desktopTools,
  activityActions,
  appUpdate,
  planSteps,
  workflow,
  detailLoading,
  selectedMaintenanceStatus,
  selectedMaintenanceOperation,
  workspaceOptions,
  actions,
  setActionError,
  setLatestContentVisible,
}: WorkspaceSceneModelInput): WorkspaceSceneProps {
  const {
    conversation: persistedConversation,
    detail,
    detailState,
    refreshDetail,
  } = projection;
  const conversation = visibleWorkspaceConversation(persistedConversation, draftConversation);
  const chatProjection = visibleChatProjection(
    conversation,
    projection,
    detailLoading,
  );
  const compactOnReturnState = compactOnReturnChatState(
    connection.snapshot,
    draftConversation ? null : persistedConversation?.id,
  );
  const currentWorkflow = workflow.state?.conversationId
    === persistedConversation?.id
    ? workflow.state
    : null;
  const goalMutationSafetyLocked = workflow.error
    ?.includes("recovery safety mode") === true;
  const conversationIsRunning = conversation?.status === "running"
    || conversation?.status === "needs-input";
  const currentGoalExecution = goalMutationSafetyLocked
    ? "idle"
    : conversationIsRunning
      ? goalExecutionStatus(projection.turns)
      : "idle";
  const currentGoalControlsBusy = goalControlsBusy({
    connectionStatus: connection.status,
    workflowLoading: workflow.loading,
    safetyLocked: goalMutationSafetyLocked,
    executionStatus: currentGoalExecution,
    busyAction,
  });
  const goalMutationControlsBusy = currentGoalControlsBusy || workflow.mutating;
  const runtimeConversation = runtimeConversationReference(
    persistedConversation,
  );
  const effectiveProjectRoot = conversation?.worktreePath ?? project?.normalizedPath ?? "";
  const projectBaseRoot = !detached && project && effectiveProjectRoot && project.normalizedPath !== effectiveProjectRoot ? project.normalizedPath : undefined;
  const snapshotProjects = connection.snapshot?.projects ?? [];
  const snapshotConversations = connection.snapshot?.conversations ?? [];
  const {
    activeTool,
    setActiveTool,
    terminalOpen,
    openTerminal,
    closeTerminal,
    stackedTools,
    toolsVisible,
    workspaceBodyRef,
    tools: toolsLayout,
    panel: panelState,
    panelPresentation,
  } = layout;
  const openPanelSurface = (surface: WorkspacePanelTab): void => {
    if (surface === "terminal") closeTerminal();
    layout.openSurface(surface);
  };
  const unavailableSurfaces: Partial<Record<WorkspacePanelTab, string>> = {};
  if (workspaceToolsUnavailable) {
    for (const surface of WORKSPACE_BOUND_SURFACES) {
      unavailableSurfaces[surface] =
        "Available after the first message creates this chat's workspace.";
    }
  }
  if (!conversation) {
    unavailableSurfaces.preview ??= "Open a chat to use the Browser.";
  }
  const effectiveActiveTool = activeTool && !unavailableSurfaces[activeTool]
    ? activeTool
    : null;
  const sheetPanel = !stackedTools && panelPresentation === "sheet";
  const usageRoute = conversation && connection.snapshot
    ? resolveComposerRouteState({
        conversationProviderId: conversation.providerId,
        selection: conversation.modelSelection,
        providers: connection.snapshot.providers,
        profiles: connection.snapshot.backendProfiles ?? [],
      })
    : null;
  const usageProvider = usageRoute?.exactIdentity
    ? usageRoute.provider ?? null
    : null;
  const usageQuotaSource = conversation && usageRoute?.exactIdentity
    ? usageQuotaSourceForSelection(
        conversation.modelSelection,
        usageRoute.profile,
      )
    : "isolated";
  const usageIdentity = conversation && usageRoute?.exactIdentity
    ? usageQuotaSource === "selected-route"
      ? {
          providerId: usageProvider?.id ?? null,
          label: usageProvider?.label
            ?? usageRoute.profile?.displayName
            ?? conversation.modelSelection.backendProfileDisplayName,
        }
      : {
          providerId: null,
          label: usageRoute.profile?.displayName
            ?? conversation.modelSelection.backendProfileDisplayName,
        }
    : null;
  const environmentSummary = buildWorkspaceSurfaceSummary({
    projectId: project?.id ?? null,
    conversationId: conversation?.id ?? null,
    connectionStatus: connection.status,
    workspaceGitStatus: workspaceTools.workspaceGitStatus,
    runs: connection.snapshot?.runs ?? [],
    messages: projection.messages,
    liveMessages: projection.liveMessages,
    attachmentGallery: detailState?.state === "ready" && detailState.conversationId === conversation?.id
      ? detailState.detail.attachmentGallery : undefined,
    gitError: workspaceTools.gitError,
    projects: snapshotProjects,
    conversations: snapshotConversations,
    usage: projection.usage,
    latestTurnId: projection.latestTurnSummary?.id ?? null,
    usageProvider,
    usageIdentity,
    usageQuotaSource,
    usageModelNames: conversation ? chatUsageModelNames(conversation.modelSelection, usageProvider) : [],
  });
  const canUpdatePlan = planActionsAvailable(conversation);
  const panelPlanSteps = visiblePlanSteps(
    planSteps,
    textPlanGate(
      projection.messages,
      projection.turns,
      conversation?.interactionMode ?? null,
      projection.latestTurnSummary?.id ?? null,
    ),
  );
  const latestPlan = projection.plans.at(-1) ?? null;
  const planDocumentText = latestPlanDocument(projection.plans, projection.turns, projection.detail?.plans ?? []);
  const visibleDetailState = detailState?.conversationId === conversation?.id
    ? detailState
    : null;
  const detailUnavailable = visibleDetailState
    && visibleDetailState.state !== "loading"
    && visibleDetailState.state !== "ready"
      ? visibleDetailState
      : null;
  const canGuideParent = (trace: SubagentTrace): boolean =>
    Boolean(conversationIsRunning
      && canFollowUpSubagentTrace(trace, projection.turns));
  const workspaceRuns = connection.snapshot?.runs ?? [];
  const activeBackgroundTasks = activeBackgroundTaskCount(
    projection.subagents,
    workspaceRuns,
    persistedConversation?.id ?? null,
    projection.turns,
  );
  const sceneCallbacks = workspaceSceneCallbacks(actions, setActionError);
  const { stopSubagent, backgroundSubagent } = sceneCallbacks;
  const setGoal = async (input: {
    source: AgentGoalSource;
    objective?: string;
    status: AgentGoalStatus;
    tokenBudget?: number | null;
  }): Promise<void> => {
    try {
      await actions.setGoal(input);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "The goal could not be updated.",
      );
      throw error;
    }
  };
  const clearGoal = async (source: AgentGoalSource): Promise<void> => {
    try {
      await actions.clearGoal(source);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "The goal could not be cleared.",
      );
      throw error;
    }
  };

  return {
    view,
    settings: {
      target: settingsTarget,
      onNavigate: onSettingsNavigate,
      settings,
      disabled: connection.status !== "online",
      providers: connection.snapshot?.providers ?? [],
      maintenanceStatuses: providerMaintenance.statuses,
      maintenanceOperations: providerMaintenance.operations,
      backendProfiles: connection.snapshot?.backendProfiles ?? [],
      backendDefaults: connection.snapshot?.backendDefaults ?? [],
      projects: connection.snapshot?.projects ?? [],
      conversations: connection.snapshot?.conversations.filter(
        ({ archivedAt }) => archivedAt === null,
      ) ?? [],
      archivedCount: connection.snapshot?.archivedConversationCount ?? 0,
      onLoadArchived: actions.loadArchivedConversations,
      databaseBackup: connection.snapshot?.databaseBackup,
      customAgents: connection.snapshot?.customAgents ?? EMPTY_LIST,
      skills: currentWorkflow?.skills ?? EMPTY_LIST,
      lifecycleDiagnostics: connection.status === "online"
        ? connection.snapshot?.lifecycleDiagnostics
        : undefined,
      ...settingsSaveActions(actions.run),
      onConnectProvider: actions.connectProvider,
      onRefreshProvider: (providerId) => {
        actions.refreshProvider(providerId);
      },
      onRefreshProviderMaintenance: (providerId) =>
        providerMaintenance.refresh(providerId, true),
      onUpdateProvider: providerMaintenance.update,
      onCancelProviderUpdate: providerMaintenance.cancel,
      onOpenProviderUpdateInstructions: (url) => {
        void window.inertia.openExternal(url).catch(() => undefined);
      },
      onChooseCodexBinary: () => {
        void actions.chooseCodexBinary().catch(() => undefined);
      },
      onReportCommand: (command) => actions.run(command.type, command),
      onRevealRuntimeLogs: () => window.inertia.revealRuntimeLogs(),
      onCopyRuntimeDiagnosticReport: () => window.inertia.copyRuntimeDiagnosticReport(
        connection.status === "online"
          ? connection.snapshot?.lifecycleDiagnostics ?? null
          : null,
      ),
      appUpdateStatus: appUpdate.status,
      checkingAppUpdate: appUpdate.checking,
      onCheckAppUpdate: () => appUpdate.check(true),
      onDownloadAppUpdate: appUpdate.download,
      onCancelAppUpdateDownload: appUpdate.cancelDownload,
      onInstallAppUpdate: appUpdate.install,
      onOpenAppRelease: appUpdate.openRelease,
      onUnarchive: (thread) =>
        actions.run("conversation.unarchive", {
          type: "conversation.unarchive",
          payload: { conversationId: thread.id },
        }),
      onOpenConversation: actions.openConversation,
      onLoadBackendProfile: backendProfileActions.loadBackendProfile,
      onCreateBackendProfile: backendProfileActions.createBackendProfile,
      onUpdateBackendProfile: backendProfileActions.updateBackendProfile,
      onSetBackendCredential: backendProfileActions.setBackendCredential,
      onClearBackendCredential: backendProfileActions.clearBackendCredential,
      onProbeBackendProfile: backendProfileActions.probeBackendProfile,
      onDiscoverBackendModels: backendProfileActions.discoverBackendModels,
      onDeleteBackendProfile: backendProfileActions.deleteBackendProfile,
      onSetBackendDefault: backendProfileActions.setBackendDefault,
      onClearBackendDefault: backendProfileActions.clearBackendDefault,
    },
    detailState: detailUnavailable ? {
      state: detailUnavailable.state,
      ...(detailUnavailable.state === "failed"
        ? { message: detailUnavailable.message }
        : {}),
      onRetry: refreshDetail,
    } : null,
    chat: {
      project,
      conversation: visibleChatConversation(
        draftConversation,
        detail?.conversation ?? null,
        conversation,
      ),
      ...(globalChatActive
        && draftConversation
        && project
        && actions.selectGlobalChatProject ? {
        newChatProjectPicker: {
          projects: snapshotProjects,
          selectedProject: project,
          disabled: connection.status !== "online"
            || busyAction === "conversation.create:draft",
          onChange: actions.selectGlobalChatProject,
        },
      } : {}),
      checkoutBranch: chatCheckoutBranch(workspaceTools.gitStatus),
      latestTurnSummary: visibleConversationLatestTurnSummary(
        persistedConversation,
        conversation,
        projection.latestTurnSummary,
      ),
      turns: projection.turns,
      messages: projection.messages,
      activities: projection.activities,
      subagents: projection.subagents,
      reasonings: projection.reasonings,
      plans: projection.plans,
      checkpoints: projection.checkpoints,
      turnGitArtifacts: projection.turnGitArtifacts,
      streaming: chatProjection.streaming,
      terminalProjections: chatProjection.terminalProjections,
      usage: chatProjection.usage,
      skills: draftConversation && draftSkills ? [...draftSkills.skills] : currentWorkflow?.skills ?? EMPTY_LIST,
      skillsCapability: draftConversation && draftSkills ? draftSkills.capability : currentWorkflow?.skillsCapability ?? null,
      skillsLoading: draftConversation && draftSkills ? draftSkills.loading : workflow.loading,
      skillsError: draftConversation && draftSkills ? draftSkills.error : workflow.error,
      promptPresets: connection.snapshot?.promptPresets ?? EMPTY_LIST,
      customAgents: connection.snapshot ? connection.snapshot.customAgents ?? EMPTY_LIST : undefined,
      onOpenCustomAgentSettings: sceneCallbacks.openCustomAgentSettings,
      onStopSubagent: stopSubagent,
      goal: persistedConversation && !globalChatActive ? {
        workflow: currentWorkflow,
        executionStatus: currentGoalExecution,
        loading: workflow.loading,
        busy: goalMutationControlsBusy,
        error: workflow.error,
        onRetry: () => workflow.refresh(true),
        onSetGoal: setGoal,
        onClearGoal: clearGoal,
      } : null,
      approvals: projection.pendingApprovals,
      inputRequests: projection.pendingInputs,
      secretRequest: projection.pendingSecret,
      providers: connection.snapshot?.providers ?? [],
      backendProfiles: connection.snapshot?.backendProfiles ?? [],
      maintenanceStatus: selectedMaintenanceStatus,
      maintenanceOperation: selectedMaintenanceOperation,
      actions: workspaceTools.projectActions,
      mentionResults: workspaceTools.mentionResults,
      showTimestamps: settings.showTimestamps,
      showThinking: settings.showThinking,
      usageDisplayMode: settings.usageDisplayMode,
      responseDensity: settings.responseDensity,
      defaultCodeWrap: settings.defaultCodeWrap,
      autoCollapseWorkLog: settings.autoCollapseWorkLog,
      showChangedFileSummaries: settings.showChangedFileSummaries,
      autoScrollToFinalAnswer: settings.autoScrollToFinalAnswer,
      promptContext: workspaceTools.pendingDiffContext,
      contextSources: workspaceOptions.contextSources,
      contextPackets: chatProjection.contextPackets,
      rolledBackTurnIds: chatProjection.rolledBackTurnIds,
      watcherWakes: chatProjection.watcherWakes,
      delegation: chatProjection.delegation,
      conversations: connection.snapshot?.conversations,
      onDelegationCommand: actions.run,
      worktreeSetup: worktreeSetupTarget(project, persistedConversation, draftConversation, snapshotConversations,
        !detached && connection.status === "online" ? actions.run : undefined),
      followedPullRequest: persistedConversation?.pullRequestFollow && !draftConversation ? {
        follow: persistedConversation.pullRequestFollow, conversationId: persistedConversation.id, projectId: persistedConversation.projectId, run: actions.run,
      } : undefined,
      onOpenConversation: actions.openConversation,
      onConversationContextCommand: actions.runConversationContextCommand ?? actions.run,
      onForkCommand: savedChatRunner(actions.run, draftConversation, snapshotConversations),
      onSecretRequestCommand: sceneCallbacks.runSecretRequestCommand,
      onQueueCommand: chatQueueRunner(actions.runQueueCommand, draftConversation, snapshotConversations),
      onLimitResetCommand: actions.runLimitResetCommand,
      previewContextUrl: desktopTools.previewUrl || null,
      providerIdentityLabels: settings.providerIdentityLabels,
      loading: (!connection.snapshot && connection.status !== "offline")
        || chatProjection.detailLoading,
      detailLoading: chatProjection.detailLoading,
      history: chatProjection.history,
      sending: busyAction === "message.send",
      onAddProject: () => void actions.importProject(),
      onCreateConversation: () => actions.createConversation(),
      onSendMessage: actions.sendMessage,
      onCompactConversation: actions.compactConversation,
      compaction: compactOnReturnState.compaction,
      compactOnReturnSetting: settings.compactOnReturn,
      ...(actions.compactAndSendMessage && persistedConversation && !draftConversation
        && !compactOnReturnState.watcherChat
        ? { onCompactAndSendMessage: actions.compactAndSendMessage }
        : {}),
      onListSkills: draftConversation && draftSkills ? draftSkills.list : actions.listSkills,
      ...providerCommandsLoader(actions, draftConversation !== null),
      onPromptPresetCommand: actions.run,
      onRespondToApproval: actions.respondToApproval,
      onRespondToInput: actions.respondToInput,
      onUpdateConversation: actions.updateConversation,
      onChooseAttachments: desktopTools.chooseComposerAttachments,
      onImportAttachments: desktopTools.importComposerAttachments,
      onReleaseAttachment: desktopTools.releaseComposerAttachment,
      onRunAction: activityActions.runProjectAction,
      onMentionQuery: workspaceTools.searchMentions,
      onConnectProvider: actions.connectProvider,
      onRefreshProvider: actions.refreshProvider,
      onOpenProviderSetup: actions.openProviderSetup,
      onOpenBackendSetup: actions.openBackendSetup,
      onOpenResume: openTerminal,
      resumeOptions: workspaceOptions.resumeOptions,
      onResumeConversation: activityActions.requestProviderResume,
      onProbeBackendProfile: backendProfileActions.probeBackendProfile,
      onRefreshProviderMaintenance: () => {
        const providerId = conversation?.providerId as
          | ProviderMaintenanceProviderId
          | undefined;
        return providerId
          ? providerMaintenance.refresh(providerId, true)
          : Promise.resolve();
      },
      onUpdateProvider: () => {
        const providerId = conversation?.providerId as
          | ProviderMaintenanceProviderId
          | undefined;
        return providerId
          ? providerMaintenance.update(providerId)
          : Promise.resolve();
      },
      onCancelProviderUpdate: providerMaintenance.cancel,
      onOpenProviderUpdateInstructions: (url) => {
        void window.inertia.openExternal(url).catch(() => undefined);
      },
      onUsageDisplayModeChange: actions.setUsageDisplayMode,
      onClearPromptContext: actions.clearPromptContext,
      onLatestContentVisibilityChange: setLatestContentVisible,
      onOpenTurnDiff: actions.openTurnDiff,
      onCompareTurnArtifacts: actions.compareTurnArtifacts,
      onOpenTurnFile: workspaceTools.openTurnFile,
      projectBaseRoot,
      onRevertCheckpoint: actions.revertCheckpoint,
      onOpenSurface: project && !globalChatActive ? layout.openSurface : undefined,
      onStop: actions.stopAgent,
    },
    checkoutBranch: project && !globalChatActive ? {
      project,
      conversation,
      gitStatus: workspaceTools.gitStatus,
      branches: workspaceTools.branches,
      branchesLoading: workspaceTools.branchesLoading,
      branchesError: workspaceTools.branchesError,
      busy: Boolean(busyAction),
      onRefreshBranches: () => workspaceTools.loadBranches(),
      onSwitchBranch: (name, remote) =>
        workspaceTools.mutateBranch("git.branch.switch", name, remote),
      onCreateBranch: (name) =>
        workspaceTools.mutateBranch("git.branch.create", name),
      onCreateConversationOnBranch: (branch) =>
        actions.createConversation(project, { kind: "branch", branch }),
      onCreateConversationInWorktree: () => {
        if (!conversation?.worktreePath) return;
        actions.createConversation(project, {
          kind: "worktree",
          branch: workspaceTools.gitStatus?.branch ?? conversation.branch,
          path: conversation.worktreePath,
        });
      },
      onCreateConversationInIsolatedWorktree: () =>
        actions.createConversation(project, { kind: "isolated-worktree" }),
    } : null,
    resizeHandle: project && toolsVisible && !globalChatActive && !sheetPanel && !panelState.maximized ? {
      label: "Resize workspace tools",
      controls: "workspace-content",
      containerRef: workspaceBodyRef,
      orientation: stackedTools ? "horizontal" : "vertical",
      pane: "after",
      value: stackedTools ? toolsLayout.height : toolsLayout.width,
      min: stackedTools ? TOOLS_MIN_HEIGHT : toolsLayout.minWidth,
      max: stackedTools ? toolsLayout.maxHeight : toolsLayout.maxWidth,
      defaultValue: stackedTools ? 320 : TOOLS_DEFAULT_WIDTH,
      onChange: stackedTools
        ? toolsLayout.onHeightChange
        : toolsLayout.onWidthChange,
      onCommit: stackedTools
        ? toolsLayout.onHeightCommit
        : toolsLayout.onWidthCommit,
      valueText: (value) => `${value} pixels for workspace tools`,
      className: "workspace-tools-resize-handle",
    } : null,
    tools: project ? (globalChatActive ? null : {
      activeTool: effectiveActiveTool,
      panel: {
        surfaces: panelState.surfaces,
        activeSurface: effectiveActiveTool,
        unavailable: unavailableSurfaces,
        presentation: stackedTools ? "stacked" : sheetPanel ? "sheet" : "inline",
        visible: toolsVisible,
        activeBackgroundTaskCount: activeBackgroundTasks,
        badges: {
          changes: workspaceTools.workspaceGitStatus?.files ?? 0,
          goal: currentWorkflow?.goals.some(({ status }) =>
            status !== "complete") ? 1 : 0,
          plan: reportedPlanStepCount(panelPlanSteps),
          attachments: environmentSummary.attachments.length,
        },
        onActivateSurface: openPanelSurface,
        onOpenSurface: openPanelSurface,
        onCloseSurface: layout.closeSurface,
        onMoveSurface: layout.moveSurface,
        onClosePanel: layout.toggleWorkspaceTools,
        maximized: panelState.maximized === true,
        onToggleMaximize: layout.toggleMaximized,
      },
      usage: {
        usage: environmentSummary.usage,
        ...(usageProvider && usageQuotaSource === "selected-route"
          ? { onRefreshUsage: () => actions.refreshUsage(usageProvider.id) }
          : {}),
      },
      contextCompaction: contextCompactionControl(
        draftConversation ? null : persistedConversation,
        compactOnReturnState.compaction,
        actions.compactConversation,
      ),
      attachments: { attachments: environmentSummary.attachments, conversationId: conversation?.id ?? null },
      agents: {
        runtimeStatus: environmentSummary.runtime.status,
        subagents: projection.subagents,
        turns: projection.turns,
        runs: workspaceRuns,
        conversationId: persistedConversation?.id ?? null,
        loadTasks: actions.loadBackgroundTasks && persistedConversation
          ? (before) => actions.loadBackgroundTasks!(persistedConversation.id, before)
          : undefined,
        onStopCommand: activityActions.stopWorkspaceRun,
        onDismissCommand: activityActions.dismissActivity,
        canFollowUpSubagent: canGuideParent,
        onFollowUpSubagent: actions.followUpSubagent,
        onOpenSubagent: (trace) => {
          if (sheetPanel) setActiveTool(null);
          requestTimelineFocus({
            conversationId: trace.conversationId,
            turnId: trace.turnId,
          });
        },
        canStopSubagent: (trace) =>
          Boolean(conversationIsRunning
            && canStopSubagentTrace(trace, projection.turns)),
        onStopSubagent: stopSubagent,
        canBackgroundSubagent: (trace) =>
          Boolean(actions.backgroundSubagent && conversationIsRunning
            && canBackgroundSubagentTrace(trace, projection.turns)),
        onBackgroundSubagent: backgroundSubagent,
      },
      gitNotice: environmentSummary.gitNotice,
      runs: {
        localServers: environmentSummary.localServers,
        checks: environmentSummary.checks,
        onStopRun: activityActions.stopWorkspaceRun,
        onOpenRunPreview: activityActions.openWorkspaceRunPreview,
        onAcknowledgeRun: activityActions.acknowledgeActivity,
        onDismissRun: activityActions.dismissActivity,
      },
      historicalDiff: workspaceTools.historicalDiff ? {
        diff: workspaceTools.historicalDiff,
        selectedPath: workspaceTools.historicalSelectedPath,
        wrapLines: settings.wrapDiffs,
        onSelectFile: workspaceTools.setHistoricalSelectedPath,
        onOpenFile: workspaceTools.openHistoricalDiffFile,
        onShowCurrentChanges: workspaceTools.showCurrentChanges,
      } : null,
      changes: {
        projectName: project.name,
        reviewTeams: reviewTeamContext(project, draftConversation ? null : persistedConversation, connection.snapshot,
          () => actions.openSettings({ section: "agents" }),
          () => { if (sheetPanel) setActiveTool(null); }),
        projectRoot: conversation?.worktreePath ?? project.normalizedPath,
        projectId: project.id,
        conversationId: persistedConversation?.id,
        pullRequestFollow: persistedConversation?.pullRequestFollow,
        busyAction,
        run: actions.run,
        onActionError: setActionError,
        changesRequest: workspaceTools.changesRequest,
        onChangesRequestHandled: workspaceTools.clearWorkspaceChangesRequest,
        snapshot: workspaceTools.workspaceGitStatus,
        loading: workspaceTools.toolsLoading,
        statusError: workspaceTools.workspaceLoadError,
        statusStale: workspaceTools.workspaceGitStale,
        summary: workspaceTools.reviewSummary,
        summaryFingerprint: workspaceTools.structuredDiff.fingerprint,
        selectionAnswer: workspaceTools.selectionReviewAnswer,
        reviewStates: workspaceTools.reviewStates,
        notes: workspaceTools.reviewNotes,
        summaryLoading: busyAction === "review.summary.generate",
        questionRunning: workspaceTools.selectionQuestionRunning,
        wrapLines: settings.wrapDiffs,
        diffLayoutScope: diffLayoutScopeFor(project.id, persistedConversation?.id ?? null, draftConversation?.id ?? null),
        lastReversal: workspaceTools.lastDiffReversal,
        onRefresh: () => {
          void workspaceTools.loadGit({ authoritative: true }).catch((error) => setActionError(
            error instanceof Error
              ? error.message
              : "Changes could not be refreshed.",
          ));
        },
        onLoadRepositoryDiff: workspaceTools.loadWorkspaceRepositoryDiff,
        onOpenWorkspaceFile: (relativePath) => actions.openProjectPath({
          projectId: project.id,
          ...runtimeConversation,
          relativePath,
          action: "open-externally",
        }),
        onGenerateSummary: workspaceTools.generateReviewSummary,
        onCancelSummary: workspaceTools.cancelReviewSummary,
        onAsk: workspaceTools.askAboutDiff,
        onCancelAsk: workspaceTools.cancelDiffQuestion,
        onRequestRevision: workspaceTools.requestDiffRevision,
        onRevert: workspaceTools.revertDiffSelection,
        onUndoReversal: workspaceTools.undoDiffReversal,
        onDismissSelectionAnswer: () =>
          workspaceTools.setSelectionReviewAnswer(null),
        onSetReviewState: workspaceTools.setDiffReviewState,
        onCreateNote: workspaceTools.createDiffReviewNote,
        onUpdateNote: workspaceTools.updateDiffReviewNote,
        onDeleteNote: workspaceTools.deleteDiffReviewNote,
        onAddTextToPrompt: workspaceTools.setPendingDiffContext,
        onAddToPrompt: (selection) =>
          workspaceTools.setPendingDiffContext(selection.reference),
      },
      files: {
        git: { snapshot: workspaceTools.workspaceGitStatus, loading: workspaceTools.gitLoading,
          unavailable: connection.status !== "online" || Boolean(workspaceTools.gitError) },
        entries: workspaceTools.workspaceEntries,
        preview: workspaceTools.filePreview,
        selectedPath: workspaceTools.selectedFile,
        selectedLocation: workspaceTools.selectedFileLocation,
        selectedMarkdownHeading: workspaceTools.selectedMarkdownHeading,
        projectRoot: conversation?.worktreePath ?? project.normalizedPath,
        projectId: project.id,
        conversationId: conversation?.id,
        loading: workspaceTools.filesLoading,
        previewLoading: workspaceTools.filePreviewLoading,
        error: workspaceTools.filesError,
        previewError: workspaceTools.filePreviewError,
        entriesTruncated: workspaceTools.entriesTruncated,
        onSelectFile: workspaceTools.selectWorkspaceFile,
        onOpenWorkspaceEntry: workspaceTools.openWorkspaceFile,
        onLoadEntries: workspaceTools.requestWorkspaceEntries,
        onSearchContent: workspaceTools.requestWorkspaceContentSearch,
        onComposerPrefill: (mode) => {
          // Reveal the composer so the user can type the question.
          if (mode === "ask" && sheetPanel) setActiveTool(null);
        },
        onRefresh: () => {
          void workspaceTools.loadGit({ scope: "workspace-status", authoritative: true }).catch(() => undefined);
          void workspaceTools.loadFiles().catch((error) => setActionError(
            error instanceof Error
              ? error.message
              : "Files could not be refreshed.",
          ));
        },
        onOpenFile: (path) => actions.openProjectPath({
          projectId: project.id,
          ...runtimeConversation,
          relativePath: path,
          action: "open-externally",
        }),
        onLoadBlame: (blameRequest) => requestGitBlame(actions.run, { projectId: project.id, ...runtimeConversation }, blameRequest),
        canSaveFile: workspaceTools.canSaveWorkspaceFile,
        onSaveFile: async (...args) => {
          const saved = await workspaceTools.saveWorkspaceFile(...args);
          void workspaceTools.loadGit({ scope: "workspace-status", authoritative: true }).catch(() => undefined);
          return saved;
        },
      },
      filesKey: `files:${project.id}:${conversation?.id ?? "project"}`,
      terminal: {
        visible: terminalOpen && !workspaceToolsUnavailable,
        projectId: project.id,
        ...runtimeConversation,
        projectName: project.name,
        status: connection.status,
        fontSize: settings.terminalFontSize,
        theme: settings.theme,
        colorTheme: settings.colorTheme,
        lightColorTheme: settings.lightColorTheme,
        darkColorTheme: settings.darkColorTheme,
        sendCommand: connection.sendCommand,
        subscribe: connection.subscribe,
        providerResumes: workspaceOptions.resumeOptions,
        actionId: activityActions.pendingActionId,
        onActionStarted: activityActions.clearPendingAction,
        resumeRequestConversationId: activityActions.pendingResumeConversationId,
        onResumeRequestHandled: activityActions.clearPendingResume,
        onClose: closeTerminal,
        onOpenWorkspaceFile: workspaceTools.openWorkspaceFile,
      },
      terminalKey: `${project.id}:${conversation?.id ?? "project"}`,
      goal: {
        workflow: currentWorkflow,
        executionStatus: currentGoalExecution,
        error: workflow.error,
        plan: latestPlan,
        subagents: projection.subagents,
        turns: projection.turns,
        busy: goalMutationControlsBusy,
        onRetry: () => workflow.refresh(true),
        onSetGoal: setGoal,
        onClearGoal: (goal) => clearGoal(goal.source),
        onInsertSkill: (skill) => {
          if (!persistedConversation) return;
          if (!requestComposerPrefill({ conversationId: persistedConversation.id, text: `${skill.name} ` })) {
            setActionError(SKILL_INSERT_UNAVAILABLE);
            return;
          }
          setActiveTool(null);
        },
        onRefreshSkills: () => {
          void actions.listSkills(true).catch((error) => setActionError(
            error instanceof Error
              ? error.message
              : "Skills could not be refreshed.",
          ));
        },
        canFollowUpSubagent: canGuideParent,
        onFollowUpSubagent: actions.followUpSubagent,
        onOpenSubagent: (trace) => {
          setActiveTool(null);
          requestTimelineFocus({
            conversationId: trace.conversationId,
            turnId: trace.turnId,
          });
        },
        canStopSubagent: (trace) =>
          Boolean(conversationIsRunning
            && canStopSubagentTrace(trace, projection.turns)),
        onStopSubagent: stopSubagent,
        onObservedChildCommand: actions.run,
      },
      plan: {
        steps: panelPlanSteps,
        document: planDocumentText,
        markdown: {
          projectRoot: effectiveProjectRoot,
          projectBaseRoot,
          projectId: project.id,
          conversationId: persistedConversation?.id,
          defaultCodeWrap: settings.defaultCodeWrap,
          onOpenProjectFile: workspaceTools.openTurnFile,
        },
        actionsDisabled: workflow.loading,
        ...(canUpdatePlan ? {
          onRefine: () => {
            void actions.updateConversation({ interactionMode: "plan" })
              .then(() => actions.sendMessage(
                "Refine the implementation plan with clearer steps, risks, and validation.",
                [],
              ))
              .catch((error) => setActionError(
                error instanceof Error
                  ? error.message
                  : "Plan mode could not be selected.",
              ));
          },
        } : {}),
        ...(canUpdatePlan && panelPlanSteps.length > 0 ? {
          onImplement: () => {
            const message = planImplementationMessage({ document: planDocumentText, steps: panelPlanSteps });
            void actions.updateConversation({ interactionMode: "build" })
              .then(() => actions.sendMessage(message, []))
              .catch((error) => setActionError(
                error instanceof Error
                  ? error.message
                  : "Build mode could not be selected.",
              ));
            setActiveTool("changes");
          },
          onImplementInNewChat: () => {
            actions.createConversation(
              project,
              planImplementationLocation(conversation, workspaceTools.gitStatus?.branch ?? null),
              { draft: planImplementationMessage({ document: planDocumentText, steps: panelPlanSteps }) },
            );
          },
        } : {}),
      },
      preview: {
        contextId: conversation?.id ?? "",
        url: desktopTools.previewUrl,
        loading: desktopTools.previewNavigation.loading,
        canGoBack: desktopTools.previewNavigation.canGoBack,
        canGoForward: desktopTools.previewNavigation.canGoForward,
        tabs: desktopTools.previewNavigation.tabs,
        activeTabId: desktopTools.previewNavigation.activeTabId,
        evidence: desktopTools.previewNavigation.evidence,
        pageFocused: desktopTools.previewNavigation.pageFocused ?? false,
        viewport: desktopTools.previewNavigation.viewport,
        agentBusy: desktopTools.previewNavigation.agentBusy ?? false,
        pickerActive: desktopTools.previewNavigation.pickerActive ?? false,
        pickerSelection: desktopTools.previewNavigation.pickerSelection ?? null,
        onNavigate: desktopTools.navigatePreview,
        onBack: () => desktopTools.previewCommand("back"),
        onForward: () => desktopTools.previewCommand("forward"),
        onReload: () => desktopTools.previewCommand("reload"),
        onViewportChange: (viewport) => desktopTools.previewCommand("viewport", viewport),
        onTogglePicker: () => desktopTools.previewCommand(desktopTools.previewNavigation.pickerActive ? "pick-cancel" : "pick-start"),
        onSubmitPickerComment: (comment) => desktopTools.previewCommand("pick-submit", undefined, comment),
        onCancelPicker: () => desktopTools.previewCommand("pick-cancel"),
        onOpenTab: () => desktopTools.previewTab("open"),
        onActivateTab: (tabId) => desktopTools.previewTab("activate", tabId),
        onCloseTab: (tabId) => desktopTools.previewTab("close", tabId),
        onInspectEvidenceImage: desktopTools.inspectPreviewEvidenceImage,
        onBoundsChange: desktopTools.setPreviewBounds,
        onOpenExternal: (url) => { void window.inertia.openExternal(url).catch((error) => setActionError(error instanceof Error ? error.message : "The URL could not be opened.")); },
      },
    }) : null,
  };
}
