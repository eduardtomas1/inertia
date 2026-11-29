import { useCallback, useMemo, useRef, useState, type ComponentProps } from "react";
import type {
  AppSettings,
  ChatAttachment,
  ProviderMaintenanceProviderId,
  ServerEvent,
  SubagentTrace,
  TurnRequestContext,
} from "@shared/contracts";
import { companionDetailSubscriptionOwner } from "@shared/runtime-detail-subscriptions";
import { isEditorId } from "@shared/editor-ids";

import type { ChatWorkspace } from "../ChatWorkspace";
import type { ConversationDetailState } from "../ConversationDetailState";
import {
  createWorkspaceSceneModel,
  type WorkspaceSceneActions,
  type WorkspaceSceneModelInput,
} from "../workspace-scene/createWorkspaceSceneModel";
import { createWorkspaceTurnActions } from "../workspace-scene/createWorkspaceTurnActions";
import {
  commandRefreshesConversationDetail,
  withRequestId,
  type CommandWithoutId,
} from "../../lib/runtimeCommands";
import { useActivityActions } from "../../hooks/useActivityActions";
import { agentWorkflowRouteIdentity, useAgentWorkflows } from "../../hooks/useAgentWorkflows";
import { useConversationProjection } from "../../hooks/useConversationProjection";
import { useConversationWorkspaceOptions } from "../../hooks/useConversationWorkspaceOptions";
import { useDesktopTools } from "../../hooks/useDesktopTools";
import { useMarkRunSeen } from "../../hooks/useMarkRunSeen";
import { usePlanSteps } from "../../hooks/usePlanSteps";
import { useStableActions, useStableController } from "../../hooks/useStableController";
import { useWorkspaceTools } from "../../hooks/useWorkspaceTools";
import { EMPTY_RIGHT_PANEL_STATE } from "../../utils/rightPanelSurfaces";
import { runningTurnPlanMode } from "../../utils/planFromText";
import { requestSubagentFollowUp, SUBAGENT_FOLLOW_UP_UNAVAILABLE } from "../../utils/subagentFollowUp";
import type { TurnArtifactTarget, TurnFileOpener } from "../../hooks/workspace-tools/useTurnArtifacts";
import type { DelegatedAgentHost, DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";

const noop = (): void => undefined;
const childArtifactsStayInHost = async (): Promise<void> => undefined;

const EMBEDDED_AGENT_LAYOUT: WorkspaceSceneModelInput["layout"] = {
  activeTool: null,
  setActiveTool: noop,
  terminalOpen: false,
  openTerminal: noop,
  closeTerminal: noop,
  stackedTools: false,
  toolsVisible: false,
  workspaceBodyRef: { current: null },
  tools: {
    width: 0,
    height: 0,
    minWidth: 0,
    maxWidth: 0,
    maxHeight: 0,
    onWidthChange: noop,
    onHeightChange: noop,
    onWidthCommit: noop,
    onHeightCommit: noop,
  },
  panel: EMPTY_RIGHT_PANEL_STATE,
  panelPresentation: "inline",
  openSurface: noop,
  activateSurface: noop,
  closeSurface: noop,
  moveSurface: noop,
  toggleWorkspaceTools: noop,
  toggleMaximized: noop,
};

export interface DelegatedAgentScene {
  detailState: ComponentProps<typeof ConversationDetailState> | null;
  chat: ComponentProps<typeof ChatWorkspace> | null;
  restoreArchived: (() => Promise<unknown>) | null;
}

export function useDelegatedAgentScene(
  { childConversationId, parentConversationId, paneOwner }: DelegatedAgentPaneProps,
  { hostTools, visible, shared, openDelegatedAgent }: DelegatedAgentHost,
): DelegatedAgentScene {
  const {
    connection,
    settings,
    request,
    actions,
    providerMaintenance,
    backendProfileActions,
    appUpdate,
    busyAction,
    setBusyAction,
    setActionError,
    sendingConversationIds,
    gitRefreshVersion,
    attentionObstructed,
    attentionVisibilityVersion,
  } = shared;
  const busyPrefix = `agent:${paneOwner}:`;
  const [latestContentVisible, setLatestContentVisible] = useState(false);
  const projection = useStableController(useConversationProjection({
    snapshot: connection.snapshot,
    status: connection.status,
    request,
    subscribe: connection.subscribe,
    targetConversationId: childConversationId,
    subscriptionOwner: companionDetailSubscriptionOwner(paneOwner),
    enabled: true,
    autoOpenPlan: false,
    onOpenPlan: noop,
    onTerminal: shared.onTerminal,
  }));
  const child = projection.conversation?.id === childConversationId ? projection.conversation : null;
  const archived = child?.archivedAt != null;
  const childProject = useMemo(
    () => child
      ? connection.snapshot?.projects.find(({ id }) => id === child.projectId) ?? null
      : null,
    [child, connection.snapshot?.projects],
  );
  useMarkRunSeen({
    request,
    runs: connection.snapshot?.runs,
    conversationId: child?.id ?? null,
    workspaceVisible: visible,
    latestContentVisible,
    obstructed: attentionObstructed,
    refresh: attentionVisibilityVersion,
  });
  const workflow = useStableController(useAgentWorkflows({
    conversationId: child?.id ?? null,
    routeIdentity: agentWorkflowRouteIdentity(child, childProject),
    status: connection.status,
    enabled: Boolean(child),
    request,
    subscribe: connection.subscribe,
  }));
  const projectionRef = useRef(projection);
  projectionRef.current = projection;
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
      if (commandRefreshesConversationDetail(command, event)) projectionRef.current.refreshDetail();
      return event;
    } catch (error) {
      if (runOptions?.reportError !== false) {
        setActionError(error instanceof Error ? error.message : "That agent action could not be completed.");
      }
      throw error;
    } finally {
      if (!passive) setBusyAction((current) => current === busyKey ? null : current);
    }
  }, [busyPrefix, connection, setActionError, setBusyAction]);
  const tools = useStableController(useWorkspaceTools({
    enabled: Boolean(child && childProject),
    project: childProject,
    conversation: child,
    detail: projection.detail,
    online: connection.status === "online",
    ignoreWhitespace: settings.ignoreWhitespace,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    refreshVersion: gitRefreshVersion,
    request,
    run,
    subscribe: connection.subscribe,
    setActionError,
    setActiveTool: noop,
    loadGitStatusOnMount: false,
    loadGitOnMount: false,
    gitStatusOnly: true,
    loadFilesOnMount: false,
  }));
  const desktopTools = useStableController(useDesktopTools({
    setActionError,
    previewOwnerId: paneOwner,
    previewContextId: null,
  }));
  const activityActions = useStableController(useActivityActions({
    project: childProject,
    conversationId: child?.id ?? null,
    run,
    openTerminal: noop,
    setActionError,
  }));
  const planSteps = usePlanSteps(
    projection.plans,
    projection.messages,
    child?.status ?? "idle",
    projection.streaming,
    runningTurnPlanMode(projection.turns, child?.interactionMode ?? null, projection.latestTurnSummary?.id ?? null),
  );
  const openInMainView = useCallback(() => {
    openDelegatedAgent(childConversationId, "main");
  }, [childConversationId, openDelegatedAgent]);
  const parent = useMemo(
    () => connection.snapshot?.conversations.find(({ id }) => id === parentConversationId) ?? null,
    [connection.snapshot?.conversations, parentConversationId],
  );
  const sharesHostCheckout = Boolean(
    parent && child
    && parent.projectId === child.projectId
    && (parent.worktreePath ?? null) === (child.worktreePath ?? null),
  );
  const openChildFile = useCallback<TurnFileOpener>((path, location, literalPath, headingId) => {
    if (sharesHostCheckout) {
      if (headingId) hostTools.openTurnFile(path, location, literalPath, headingId);
      else hostTools.openTurnFile(path, location, literalPath);
      return;
    }
    if (!child) return;
    const editor = settings.preferredEditor;
    actions.openProjectPath({
      projectId: child.projectId,
      conversationId: child.id,
      relativePath: path,
      ...(isEditorId(editor)
        ? {
            action: "open-in-editor" as const,
            editor,
            ...(location ? {
              line: location.startLine,
              ...(location.startColumn !== undefined ? { column: location.startColumn } : {}),
            } : {}),
          }
        : { action: "open-externally" as const }),
    });
  }, [actions, child, hostTools, settings.preferredEditor, sharesHostCheckout]);
  const artifactTarget = useMemo<TurnArtifactTarget>(
    () => ({ conversationId: childConversationId, openFile: openChildFile }),
    [childConversationId, openChildFile],
  );
  const turnActions = useMemo(() => createWorkspaceTurnActions({
    conversation: child,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    run,
    loadGit: tools.loadGit,
    openTurnDiff: childArtifactsStayInHost,
    compareTurnArtifacts: childArtifactsStayInHost,
  }), [child, run, settings.confirmDestructiveActions, tools.loadGit]);
  const sceneActions = useStableActions<WorkspaceSceneActions>({
    ...actions,
    openConversation: (conversationId: string) => {
      openDelegatedAgent(conversationId, "primary");
      return true;
    },
    setUsageDisplayMode: (usageDisplayMode: AppSettings["usageDisplayMode"]) => {
      void actions.updateSettings({ usageDisplayMode }).catch(() => undefined);
    },
    clearPromptContext: () => tools.setPendingDiffContext(null),
    sendMessage: async (content: string, attachments: ChatAttachment[], context?: TurnRequestContext) =>
      await actions.sendMessageToConversation(childConversationId, content, attachments, context, false),
    compactConversation: async (instruction?: string) =>
      await actions.compactConversation(childConversationId, instruction),
    compactAndSendMessage: async (content: string, attachments: ChatAttachment[], context?: TurnRequestContext) => {
      if (!actions.compactAndSendToConversation) throw new Error("This chat is not ready to send.");
      return await actions.compactAndSendToConversation(childConversationId, content, attachments, context, false);
    },
    listSkills: workflow.listSkills,
    listProviderCommands: workflow.listProviderCommands,
    setGoal: workflow.setGoal,
    clearGoal: workflow.clearGoal,
    updateConversation: async (update: Parameters<WorkspaceSceneActions["updateConversation"]>[0]) => {
      await actions.updateConversationById(childConversationId, update);
    },
    followUpSubagent: (trace: SubagentTrace) => {
      if (requestSubagentFollowUp(childConversationId, trace, projection.turns) === "unavailable") {
        setActionError(SUBAGENT_FOLLOW_UP_UNAVAILABLE);
      }
    },
    ...turnActions,
    openTurnDiff: (turnId: string, path?: string) => {
      void hostTools.openTurnDiff(turnId, path, artifactTarget);
    },
    compareTurnArtifacts: (earlierTurnId: string, laterTurnId: string) => {
      void hostTools.compareTurnArtifacts(earlierTurnId, laterTurnId, artifactTarget);
    },
    run,
  });
  const workspaceOptions = useConversationWorkspaceOptions({
    connection,
    projection,
    draftConversation: null,
    project: childProject,
    workspaceToolsUnavailable: false,
  });
  const maintenanceProvider = child?.providerId as ProviderMaintenanceProviderId | undefined;
  const model = useMemo(() => createWorkspaceSceneModel({
    view: "workspace",
    settingsTarget: null,
    settings,
    busyAction: busyAction?.startsWith(busyPrefix) ? busyAction.slice(busyPrefix.length) : null,
    project: childProject,
    draftConversation: null,
    globalChatActive: false,
    workspaceToolsUnavailable: false,
    connection,
    providerMaintenance,
    projection,
    layout: EMBEDDED_AGENT_LAYOUT,
    workspaceTools: tools,
    backendProfileActions,
    desktopTools,
    activityActions,
    appUpdate,
    planSteps,
    workflow,
    detailLoading: Boolean(
      projection.detailState?.conversationId !== childConversationId
      || projection.detailState.state === "loading",
    ),
    selectedMaintenanceStatus: maintenanceProvider
      ? providerMaintenance.statuses.get(maintenanceProvider) ?? null
      : null,
    selectedMaintenanceOperation: maintenanceProvider
      ? providerMaintenance.operations.get(maintenanceProvider) ?? null
      : null,
    workspaceOptions,
    actions: sceneActions,
    setActionError,
    setLatestContentVisible,
  }), [
    activityActions,
    appUpdate,
    backendProfileActions,
    busyAction,
    busyPrefix,
    childConversationId,
    childProject,
    connection,
    desktopTools,
    maintenanceProvider,
    planSteps,
    projection,
    providerMaintenance,
    sceneActions,
    setActionError,
    settings,
    tools,
    workflow,
    workspaceOptions,
  ]);
  return useMemo((): DelegatedAgentScene => {
    if (model.detailState) return { detailState: model.detailState, chat: null, restoreArchived: null };
    if (!child || !childProject) {
      return !projection.detailState || projection.detailState.state === "loading" || !connection.snapshot
        ? { detailState: null, chat: null, restoreArchived: null }
        : { detailState: { state: "missing", onRetry: projection.refreshDetail }, chat: null, restoreArchived: null };
    }
    const chat = {
      ...model.chat,
      sending: sendingConversationIds.has(childConversationId),
      onOpenSurface: undefined,
      onOpenResume: openInMainView,
      onOpenTurnFile: openChildFile,
      actions: [],
      resumeOptions: [],
    };
    if (!archived) return { detailState: null, chat, restoreArchived: null };
    return {
      detailState: null,
      chat: {
        ...chat,
        approvals: [],
        inputRequests: [],
        goal: null,
        onDelegationCommand: undefined,
        onForkCommand: undefined,
        onQueueCommand: undefined,
        onSecretRequestCommand: undefined,
        onStopSubagent: undefined,
        onCompactAndSendMessage: undefined,
      },
      restoreArchived: () => run("conversation.unarchive", {
        type: "conversation.unarchive",
        payload: { conversationId: childConversationId },
      }),
    };
  }, [
    archived,
    child,
    childConversationId,
    childProject,
    connection.snapshot,
    model,
    openChildFile,
    openInMainView,
    projection.detailState,
    projection.refreshDetail,
    run,
    sendingConversationIds,
  ]);
}
