import type { LimitResetCommandRunner } from "../components/composer/limitResetClient";
import {
  useCallback,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  AppSettings,
  ChatAttachment,
  Conversation,
  ConversationCompactAndSendResult,
  MessageSendAcceptance,
  Project,
  ProviderMaintenanceProviderId,
  ServerEvent,
  SubagentTrace,
  TurnRequestContext,
} from "@shared/contracts";

import type { useAppUpdate } from "../app-update";
import type { SplitPaneDetails } from "../components/WorkspaceScene";
import type { DelegatedAgentHostTools } from "../components/delegated-agents/delegatedAgentHostTools";
import {
  createWorkspaceSceneModel,
  type WorkspaceSceneActions,
} from "../components/workspace-scene/createWorkspaceSceneModel";
import { createWorkspaceTurnActions } from "../components/workspace-scene/createWorkspaceTurnActions";
import {
  commandRefreshesConversationDetail,
  withRequestId,
  type CommandWithoutId,
} from "../lib/runtimeCommands";
import { requestSubagentFollowUp, SUBAGENT_FOLLOW_UP_UNAVAILABLE } from "../utils/subagentFollowUp";
import type { SplitPaneOwner } from "../utils/splitLayout";
import { focusWorkspacePreviewAddress } from "../utils/workspacePreviewFocus";
import {
  useActivityActions,
  type PreviewWorkspaceRun,
} from "./useActivityActions";
import {
  agentWorkflowRouteIdentity,
  useAgentWorkflows,
} from "./useAgentWorkflows";
import type { useBackendProfiles } from "./useBackendProfiles";
import type {
  ConversationPaneLayout,
} from "./useConversationPaneLayout";
import { useConversationProjection } from "./useConversationProjection";
import { useConversationWorkspaceOptions } from "./useConversationWorkspaceOptions";
import { useMarkRunSeen } from "./useMarkRunSeen";
import { usePlanSteps } from "./usePlanSteps";
import { runningTurnPlanMode } from "../utils/planFromText";
import { useDesktopTools } from "./useDesktopTools";
import type { useInertiaConnection } from "./useInertiaConnection";
import type { useProviderMaintenance } from "./useProviderMaintenance";
import {
  useStableActions,
  useStableController,
} from "./useStableController";
import { useWorkspaceTools } from "./useWorkspaceTools";
import type { QueueCommandRunner } from "../components/composer/runtimeQueueClient";
import type { ConversationBackgroundTasksLoader } from "./useAppRuntimeActions";

type Connection = ReturnType<typeof useInertiaConnection>;
type ProviderMaintenance = ReturnType<typeof useProviderMaintenance>;
type BackendProfileActions = ReturnType<typeof useBackendProfiles>;
type AppUpdate = ReturnType<typeof useAppUpdate>;

const unavailableLimitReset: LimitResetCommandRunner = async () => { throw new Error("Reset actions are unavailable."); };
const unavailableQueue: QueueCommandRunner = async () => { throw new Error("Message queues are unavailable."); };
const unavailableBackgroundTasks: ConversationBackgroundTasksLoader = async () => { throw new Error("Background tasks are unavailable."); };

interface SplitWorkspaceSceneController {
  pane: SplitPaneDetails | null;
  tools: DelegatedAgentHostTools;
  openWorkspaceRunPreview: (run: PreviewWorkspaceRun) => void;
}

export interface SplitWorkspaceActions
  extends Pick<
    WorkspaceSceneActions,
    | "runQueueCommand"
    | "runLimitResetCommand"
    | "loadBackgroundTasks"
    | "importProject"
    | "createConversation"
    | "respondToApproval"
    | "respondToInput"
    | "updateSettings"
    | "chooseCodexBinary"
    | "refreshProvider"
    | "refreshUsage"
    | "connectProvider"
    | "openProviderSetup"
    | "openBackendSetup"
    | "openSettings"
    | "openProjectPath"
  > {
  sendMessageToConversation: (
    conversationId: string,
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
    activate?: boolean,
  ) => Promise<MessageSendAcceptance | null>;
  compactConversation: (
    conversationId: string,
    instruction?: string,
  ) => Promise<{
    message: string;
    instructionForwarded: boolean;
  }>;
  compactAndSendToConversation?: (
    conversationId: string,
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
    activate?: boolean,
  ) => Promise<ConversationCompactAndSendResult>;
  updateConversationById: (
    conversationId: string,
    update: Parameters<WorkspaceSceneActions["updateConversation"]>[0],
  ) => Promise<void>;
}

interface UseSplitWorkspaceSceneOptions {
  owner: Exclude<SplitPaneOwner, "primary">;
  splitConversation: Conversation | null;
  visible: boolean;
  layout: ConversationPaneLayout;
  snapshotProjects: Project[];
  settings: AppSettings;
  connection: Connection;
  providerMaintenance: ProviderMaintenance;
  backendProfileActions: BackendProfileActions;
  appUpdate: AppUpdate;
  busyAction: string | null;
  setBusyAction: Dispatch<SetStateAction<string | null>>;
  setActionError: Dispatch<SetStateAction<string | null>>;
  gitRefreshVersion: number;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  actions: SplitWorkspaceActions;
  sendingConversationIds: ReadonlySet<string>;
  onTerminal: () => void;
  attentionObstructed: boolean;
  attentionVisibilityVersion: number;
}

/**
 * Owns every stateful controller behind one split pane. Nothing in this
 * hook resolves paths or tools through the primary project, which makes the
 * cross-project split boundary explicit and reviewable.
 */
export function useSplitWorkspaceScene({
  owner,
  splitConversation,
  visible,
  layout,
  snapshotProjects,
  settings,
  connection,
  providerMaintenance,
  backendProfileActions,
  appUpdate,
  busyAction,
  setBusyAction,
  setActionError,
  gitRefreshVersion,
  request,
  actions,
  sendingConversationIds,
  onTerminal,
  attentionObstructed,
  attentionVisibilityVersion,
}: UseSplitWorkspaceSceneOptions): SplitWorkspaceSceneController {
  const busyPrefix = `split:${owner}:`;
  const [latestContentVisible, setLatestContentVisible] = useState(false);
  const splitProject = useMemo(
    () => splitConversation
      ? snapshotProjects.find(
          ({ id }) => id === splitConversation.projectId,
        ) ?? null
      : null,
    [snapshotProjects, splitConversation],
  );
  const projection = useStableController(useConversationProjection({
    snapshot: connection.snapshot,
    status: connection.status,
    request,
    subscribe: connection.subscribe,
    pendingInteractions: connection.pendingInteractions,
    targetConversationId: splitConversation?.id ?? null,
    subscriptionOwner: owner,
    enabled: Boolean(splitConversation),
    autoOpenPlan: false,
    onOpenPlan: () => undefined,
    onTerminal,
  }));
  useMarkRunSeen({
    request,
    runs: connection.snapshot?.runs,
    conversationId: splitConversation?.id ?? null,
    workspaceVisible: visible,
    latestContentVisible,
    obstructed: attentionObstructed,
    refresh: attentionVisibilityVersion,
  });
  const workflow = useStableController(useAgentWorkflows({
    conversationId: splitConversation?.id ?? null,
    routeIdentity: agentWorkflowRouteIdentity(
      splitConversation,
      splitProject,
    ),
    status: connection.status,
    enabled: Boolean(splitConversation),
    request,
    subscribe: connection.subscribe,
  }));
  const run = useCallback(async (
    key: string,
    command: CommandWithoutId,
    runOptions?: { passive?: boolean; reportError?: boolean },
  ): Promise<ServerEvent> => {
    const busyKey = `${busyPrefix}${key}`;
    const passive = runOptions?.passive === true;
    if (!passive) {
      setBusyAction(busyKey);
      setActionError(null);
    }
    try {
      const event = await connection.sendCommand(withRequestId(command));
      if (commandRefreshesConversationDetail(command, event)) {
        projection.refreshDetail();
      }
      return event;
    } catch (error) {
      if (runOptions?.reportError !== false) setActionError(
        error instanceof Error
          ? error.message
          : "That split-chat action could not be completed.",
      );
      throw error;
    } finally {
      if (!passive) setBusyAction((current) => current === busyKey ? null : current);
    }
  }, [
    busyPrefix,
    connection,
    projection,
    setActionError,
    setBusyAction,
  ]);
  const tools = useStableController(useWorkspaceTools({
    enabled: Boolean(splitConversation && splitProject),
    project: splitProject,
    conversation: splitConversation,
    detail: projection.detail,
    online: connection.status === "online",
    ignoreWhitespace: settings.ignoreWhitespace,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    refreshVersion: gitRefreshVersion,
    request,
    run,
    subscribe: connection.subscribe,
    setActionError,
    setActiveTool: layout.setActiveTool,
    onBranchChanged: onTerminal,
    loadGitStatusOnMount: Boolean(splitConversation && splitProject),
    loadGitOnMount:
      layout.activeTool === "changes"
      || layout.activeTool === "files",
    gitStatusOnly: layout.activeTool === "files",
    loadFilesOnMount: layout.activeTool === "files",
  }));
  const desktopTools = useStableController(useDesktopTools({
    setActionError,
    previewOwnerId: owner,
    previewContextId: visible ? splitConversation?.id ?? null : null,
  }));
  const activatePreviewContext = useCallback((run: PreviewWorkspaceRun) => {
    if (
      !splitProject
      || !splitConversation
      || run.projectId !== splitProject.id
      || run.conversationId !== splitConversation.id
    ) {
      return false;
    }
    layout.setActiveTool("preview");
    return true;
  }, [layout, splitConversation, splitProject]);
  const focusPreview = useCallback(() => {
    focusWorkspacePreviewAddress(owner);
  }, [owner]);
  const activityActions = useStableController(useActivityActions({
    project: splitProject,
    conversationId: splitConversation?.id ?? null,
    run,
    openTerminal: layout.openTerminal,
    setActionError,
    activateContext: activatePreviewContext,
    navigatePreview: desktopTools.navigatePreview,
    focusPreview,
  }));
  const planSteps = usePlanSteps(
    projection.plans,
    projection.messages,
    splitConversation?.status ?? "idle",
    projection.streaming,
    runningTurnPlanMode(
      projection.turns,
      splitConversation?.interactionMode ?? null,
      projection.latestTurnSummary?.id ?? null,
    ),
  );
  const turnActions = useMemo(() => createWorkspaceTurnActions({
    conversation: splitConversation,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    run,
    loadGit: tools.loadGit,
    openTurnDiff: tools.openTurnDiff,
    compareTurnArtifacts: tools.compareTurnArtifacts,
  }), [
    run,
    settings.confirmDestructiveActions,
    splitConversation,
    tools,
  ]);
  const sceneActions = useStableActions({
    ...actions,
    setUsageDisplayMode: (usageDisplayMode: AppSettings["usageDisplayMode"]) => {
      void actions.updateSettings({ usageDisplayMode }).catch(() => undefined);
    },
    clearPromptContext: () => tools.setPendingDiffContext(null),
    sendMessage: async (
      content: string,
      attachments: ChatAttachment[],
      context?: TurnRequestContext,
    ) => {
      if (!splitConversation) return null;
      return await actions.sendMessageToConversation(
        splitConversation.id,
        content,
        attachments,
        context,
        false,
      );
    },
    compactConversation: async (instruction?: string) => {
      if (!splitConversation) {
        throw new Error("This chat is not ready to compact.");
      }
      return await actions.compactConversation(
        splitConversation.id,
        instruction,
      );
    },
    compactAndSendMessage: async (
      content: string,
      attachments: ChatAttachment[],
      context?: TurnRequestContext,
    ) => {
      if (!splitConversation || !actions.compactAndSendToConversation) {
        throw new Error("This chat is not ready to send.");
      }
      return await actions.compactAndSendToConversation(
        splitConversation.id,
        content,
        attachments,
        context,
        false,
      );
    },
    listSkills: workflow.listSkills,
    listProviderCommands: workflow.listProviderCommands,
    setGoal: workflow.setGoal,
    clearGoal: workflow.clearGoal,
    updateConversation: async (
      update: Parameters<WorkspaceSceneActions["updateConversation"]>[0],
    ): Promise<void> => {
      if (splitConversation) {
        await actions.updateConversationById(splitConversation.id, update);
      }
    },
    followUpSubagent: (trace: SubagentTrace) => {
      if (splitConversation && requestSubagentFollowUp(splitConversation.id, trace, projection.turns) === "unavailable") {
        setActionError(SUBAGENT_FOLLOW_UP_UNAVAILABLE);
      }
    },
    ...turnActions,
    stopSubagent: async (trace: SubagentTrace) => {
      try {
        await turnActions.stopSubagent(trace);
      } catch (error) {
        setActionError(error instanceof Error
          ? error.message
          : "The delegated task could not be stopped.");
        throw error;
      }
    },
    run,
    runQueueCommand: actions.runQueueCommand ?? unavailableQueue,
    runLimitResetCommand: actions.runLimitResetCommand ?? unavailableLimitReset,
    loadBackgroundTasks: actions.loadBackgroundTasks ?? unavailableBackgroundTasks,
  });
  const workspaceOptions = useConversationWorkspaceOptions({
    connection,
    projection,
    draftConversation: null,
    project: splitProject,
    workspaceToolsUnavailable: false,
  });
  const model = useMemo(() => createWorkspaceSceneModel({
    view: "workspace",
    settingsTarget: null,
    settings,
    busyAction: busyAction?.startsWith(busyPrefix)
      ? busyAction.slice(busyPrefix.length)
      : null,
    project: splitProject,
    draftConversation: null,
    globalChatActive: false,
    workspaceToolsUnavailable: false,
    connection,
    providerMaintenance,
    projection,
    layout,
    workspaceTools: tools,
    backendProfileActions,
    desktopTools,
    activityActions,
    appUpdate,
    planSteps,
    workflow,
    detailLoading: Boolean(
      splitConversation
      && (
        projection.detailState?.conversationId !== splitConversation.id
        || projection.detailState.state === "loading"
      )
    ),
    selectedMaintenanceStatus: splitConversation
      ? providerMaintenance.statuses.get(
          splitConversation.providerId as ProviderMaintenanceProviderId,
        ) ?? null
      : null,
    selectedMaintenanceOperation: splitConversation
      ? providerMaintenance.operations.get(
          splitConversation.providerId as ProviderMaintenanceProviderId,
        ) ?? null
      : null,
    workspaceOptions,
    actions: sceneActions,
    setActionError,
    setLatestContentVisible,
  }), [
    activityActions,
    appUpdate,
    backendProfileActions,
    workspaceOptions,
    busyAction,
    busyPrefix,
    connection,
    desktopTools,
    layout,
    planSteps,
    projection,
    providerMaintenance,
    sceneActions,
    setActionError,
    settings,
    splitConversation,
    splitProject,
    tools,
    workflow,
  ]);

  const pane = useMemo((): SplitPaneDetails | null => {
    if (!splitConversation || !splitProject) return null;
    return {
      owner,
      conversationId: splitConversation.id,
      title: splitConversation.title,
      projectName: splitProject.name,
      project: splitProject,
      toolsOpen: layout.toolsVisible,
      onToggleTools: layout.toggleWorkspaceTools,
      terminalOpen: layout.terminalOpen,
      onToggleTerminal: layout.toggleTerminal,
      scene: {
        detailState: model.detailState,
        chat: {
          ...model.chat,
          sending: sendingConversationIds.has(splitConversation.id),
        },
        checkoutBranch: model.checkoutBranch,
        resizeHandle: model.resizeHandle,
        tools: model.tools,
      },
    };
  }, [
    layout.toolsVisible,
    layout.terminalOpen,
    layout.toggleTerminal,
    layout.toggleWorkspaceTools,
    model,
    owner,
    sendingConversationIds,
    splitConversation,
    splitProject,
  ]);
  const agentTraces = projection.detail?.agentTraces;
  const detailConversationId = projection.detail?.conversation.id;
  return useMemo(() => ({
    pane,
    tools,
    agentTraces,
    detailConversationId,
    openWorkspaceRunPreview: activityActions.openWorkspaceRunPreview,
  }), [activityActions.openWorkspaceRunPreview, agentTraces, detailConversationId, pane, tools]);
}
