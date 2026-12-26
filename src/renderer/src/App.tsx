import { CursorSdkContext } from "./components/cursor-sdk/CursorSdkContext";
import { layoutStorage } from "./utils/layoutStorage";
import { openLineageAware } from "./utils/openLineageAware";
import { UsageLimitsProvider } from "./components/usage-limits-context";
import { WorkingIndicatorProvider } from "./components/working-indicator/WorkingIndicatorContext";
import { TimelineRuntimeProviders } from "./components/response-timeline/TimelineRuntimeProviders";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SettingsProfilePanel, SettingsSection, SettingsTarget } from "./lib/settingsTarget";
import { useSettingsMode } from "./hooks/useSettingsMode";
import { useDiagnosticNavigation } from "./hooks/useDiagnosticNavigation";
import {
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentInputRequest,
  type AppSettingsUpdate,
  type UsageDisplayMode,
  type Conversation,
  type Project,
  type ProviderId,
  type ProviderMaintenanceProviderId,
  type SubagentTrace,
} from "@shared/contracts";
import type { AppShortcutKey } from "@shared/keybindings";
import type { MessageSearchHit, MessageSearchTarget } from "@shared/message-search";
import { detachedChatWindowTitle } from "@shared/desktop-window-title";
import { DEFAULT_QUOTA_WARNINGS } from "@shared/quota-warnings";
import type { ProviderAuthMethod } from "@shared/provider";
import { useConversationNavigation } from "./hooks/useConversationNavigation";
import "./detached-chat-workbench.css";
import { AppLayout } from "./components/AppLayout";
import { SidebarGroupActionsProvider } from "./components/sidebar/SidebarGroupActions";
import { SidebarProfilesProvider } from "./components/sidebar/SidebarProfiles";
import { connectionToastError, RuntimeConnectionProvider } from "./components/RuntimeConnectionStatus";
import { DialogPresence } from "./components/DialogPresence";
import { LoadingMark } from "./components/ui";
import { useInertiaConnection } from "./hooks/useInertiaConnection";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import { useHelpGuideOpen } from "./hooks/useHelpGuideOpen";
import { useProviderMaintenance } from "./hooks/useProviderMaintenance";
import { useUpdateEverything } from "./hooks/useUpdateEverything";
import { useProviderQuotaNotices } from "./hooks/useProviderQuotaNotices";
import { useConversationProjection } from "./hooks/useConversationProjection";
import { usePlanSteps } from "./hooks/usePlanSteps";
import { useAsyncOperationQueue, useAuthoritativeConversationCreateQueue, useWorkspaceAuthorityCommandQueue } from "./hooks/useConversationSelectionQueue";
import { useDraftSkills } from "./hooks/useDraftSkills";
import { agentWorkflowRouteIdentity, agentWorkflowTargetConversation, useAgentWorkflows } from "./hooks/useAgentWorkflows";
import { useBackendProfiles } from "./hooks/useBackendProfiles";
import { useDesktopTools } from "./hooks/useDesktopTools";
import { useDetachedChatWindows, useDockedTerminalOpen } from "./hooks/useDetachedChatWindows";
import { useDraftConversation } from "./hooks/useDraftConversation";
import { useActivityActions, type PreviewWorkspaceRun } from "./hooks/useActivityActions";
import { useStableActions, useStableController } from "./hooks/useStableController";
import { useAppUpdate } from "./app-update";
import { useWorkspaceTools } from "./hooks/useWorkspaceTools";
import { useConversationPaneLayout } from "./hooks/useConversationPaneLayout";
import { useSplitPanes } from "./hooks/useSplitPanes";
import { useSplitPaneScenes } from "./hooks/useSplitPaneScenes";
import { usePrimaryWorkspaceScene } from "./components/workspace-scene/usePrimaryWorkspaceScene";
import { useMultiSpawn } from "./hooks/useMultiSpawn";
import { DuoJudgeNoticeContext } from "./components/DuoJudgeNoticeContext";
import {
  LIBRARY_NAVIGATION_COPY,
  LibraryAnswerContext,
  savedAnswersByMessage,
  type LibraryAnswerController,
} from "./components/library/LibraryAnswerContext";
import { AssistantCitationAppNavigationContext, type OpenAssistantCitationAcrossChats } from "./components/citations/AssistantCitationNavigation";
import type { AssistantCitation } from "@shared/assistant-citations";
import { useProjectChatNavigation } from "./hooks/useProjectChatNavigation";
import { useAppRuntimeActions } from "./hooks/useAppRuntimeActions";
import { useTheme } from "./hooks/useTheme";
import { transferDraftWorkspacePanel, useWorkspaceLayout } from "./hooks/useWorkspaceLayout";
import { useDocumentPresence } from "./hooks/useDocumentPresence";
import { useSnapshotQueue } from "./hooks/useSnapshotQueue";
import { workspaceAttentionObstructed } from "./utils/attentionVisibility";
import { useMarkRunSeen } from "./hooks/useMarkRunSeen";
import { activeWorkspaceProject } from "./utils/activeWorkspaceProject";
import type { ConversationGroup } from "@shared/conversation-groups";
import { type NewConversationLocation } from "./lib/newConversation";
import { useLaunchRequests } from "./hooks/useLaunchRequests";
import { focusWorkspacePreviewAddress } from "./utils/workspacePreviewFocus";
import { defaultConversationPayloadForProject } from "./utils/defaultConversationSelection";
import { cacheColorTheme, cacheThemePreference } from "./utils/theme";
import { runningTurnPlanMode } from "./utils/planFromText";
import { cachedAppSettings } from "./utils/cachedSettings";
import { applyInterfaceScale } from "./utils/interfaceScale";
import { withRequestId, type CommandWithoutId } from "./lib/runtimeCommands";
import { draftWorkspaceToolsUnavailableReason } from "./utils/draftWorkspaceAvailability";
import { forgetWorkspaceBoundLastTool } from "./utils/workspaceStartup";
import { openPanelSurfaceChooser, panelShortcutOrigin } from "./utils/globalShortcuts";
import { deliverNewChatDraft, newChatDraftTarget, pendingNewChatDraft, type PendingNewChatDraft } from "./utils/newChatDraft";
import type { SplitDropZone } from "./utils/splitConversation";
import { applySplitDrop, planSplitDrop, type SplitDropPlan, type SplitPaneOwner } from "./utils/splitLayout";
import { createWorkspaceSceneModel } from "./components/workspace-scene/createWorkspaceSceneModel";
import { activeChatCompactAndSend } from "./utils/activeChatCompactAndSend";
import { useConversationWorkspaceOptions } from "./hooks/useConversationWorkspaceOptions";
import { createWorkspaceTurnActions } from "./components/workspace-scene/createWorkspaceTurnActions";
import { requestSubagentFollowUp, SUBAGENT_FOLLOW_UP_UNAVAILABLE } from "./utils/subagentFollowUp";
import { prepareComposerDetachment } from "./utils/composerOwnership";
import { liveTerminalIdsForHandoff } from "./components/terminalTabStorage";
import type { AppView } from "./appView";
import { focusNewChatComposer } from "./utils/focusNewChatComposer";
import { useWatcherSurfaceController } from "./hooks/useWatcherSurface";
import { WatcherContext } from "./components/watcher/watcherContext";
import { WatcherAttachHost } from "./components/watcher/WatcherAttachHost";
import { lazySurface } from "./components/lazySurface";
import { failedDialog } from "./components/surfaceFailure";
const focusPrimaryPreview = (): void => focusWorkspacePreviewAddress("primary");
const DETACHED_CHAT_TOOLS_REASON = "Unavailable while this chat is detached.";

export function commandMayChangeWorkspaceAuthority(
  command: CommandWithoutId,
): boolean {
  switch (command.type) {
    case "project.create":
    case "project.select":
    case "project.remove":
    case "conversation.select":
    case "conversation.archive":
    case "conversation.delete":
      return true;
    case "conversation.create":
      return command.payload.activate !== false;
    default:
      return false;
  }
}
const AddProjectDialog = lazySurface(async () => ({ default: (await import("./components/AddProjectDialog")).AddProjectDialog }), failedDialog("Add project"));
export default function App(): React.JSX.Element {
  const connection = useStableController(useInertiaConnection());
  const detachedChats = useDetachedChatWindows(connection.snapshot, connection.sendCommand);
  const sendCommand = connection.sendCommand;
  const appUpdate = useStableController(useAppUpdate());
  const providerQuotaNotices = useStableController(
    useProviderQuotaNotices(
      connection.snapshot?.providers ?? [],
      connection.snapshot?.settings.quotaWarnings ?? DEFAULT_QUOTA_WARNINGS,
    ),
  );
  const documentPresence = useDocumentPresence();
  const documentActive = documentPresence > 1;
  const documentVisible = documentPresence > 0;
  const providerMaintenance = useStableController(
    useProviderMaintenance(
      connection.snapshot,
      sendCommand,
      connection.subscribe,
    ),
  );
  const [view, setView] = useState<AppView>("workspace");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [dailyWorkOpen, setDailyWorkOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tasksFocusAddRequest, setTasksFocusAddRequest] = useState(0);
  if (view !== "tasks" && tasksFocusAddRequest !== 0) setTasksFocusAddRequest(0);
  const helpOpen = useHelpGuideOpen();
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [authRequest, setAuthRequest] = useState<{
    providerId: ProviderId;
    method: ProviderAuthMethod;
  } | null>(null);
  const authProviderId = authRequest?.providerId ?? null;
  const [latestContentVisible, setLatestContentVisible] = useState(false);
  const [attentionVisibilityVersion, setAttentionVisibilityVersion] = useState(0);
  const [gitRefreshVersion, setGitRefreshVersion] = useState(0);
  const refreshGit = useCallback(() => setGitRefreshVersion((version) => version + 1), []);
  const [suppressedMainConversationIds, setSuppressedMainConversationIds] =
    useState<Set<string>>(() => new Set());
  const split = useSplitPanes({
    snapshot: connection.snapshot,
    detachedConversationIds: detachedChats.conversationIds,
    detachedReady: detachedChats.ready,
  });
  const {
    splitConversationId,
    splitConversation,
    splitSelectionTransitionsRef,
    setSecondaryPaneFirst,
    updateSplitConversationId,
    ownerOf: splitOwnerOf,
    setPaneConversation: setSplitPaneConversation,
    commitLayout: commitSplitLayout,
    closePane: closeSplitPane,
  } = split;
  const splitActive = split.visibleOwners.length > 0;
  const conversationSelectionGenerationRef = useRef(0);
  const settings = useMemo(
    () => connection.snapshot?.settings ?? cachedAppSettings(),
    [connection.snapshot?.settings],
  );
  useTheme(settings);
  useEffect(() => {
    if (detachedChats.conversationIds.size === 0) return;
    setSuppressedMainConversationIds((current) => {
      const next = new Set(current);
      let changed = false;
      for (const conversationId of detachedChats.conversationIds) {
        if (!next.has(conversationId)) {
          next.add(conversationId);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [detachedChats.conversationIds]);
  useEffect(() => {
    const preference = connection.snapshot?.settings.theme;
    if (!preference) return;
    cacheThemePreference(layoutStorage, preference);
    void window.inertia.syncThemePreference(preference).catch(() => undefined);
  }, [connection.snapshot?.settings.theme]);
  const boundShortcutKeys = connection.snapshot
    ? Object.values(connection.snapshot.settings.keybindings).join("")
    : null;
  useEffect(() => {
    if (boundShortcutKeys === null) return;
    const keys = [...boundShortcutKeys] as AppShortcutKey[];
    void window.inertia.syncAppShortcutKeys(keys).catch(() => undefined);
  }, [boundShortcutKeys]);
  useEffect(() => {
    const colorTheme = connection.snapshot?.settings.colorTheme;
    if (!colorTheme) return;
    cacheColorTheme(layoutStorage, colorTheme);
    cacheColorTheme(layoutStorage, connection.snapshot?.settings.lightColorTheme ?? colorTheme, "light");
    cacheColorTheme(layoutStorage, connection.snapshot?.settings.darkColorTheme ?? colorTheme, "dark");
  }, [connection.snapshot?.settings.colorTheme, connection.snapshot?.settings.lightColorTheme, connection.snapshot?.settings.darkColorTheme]);
  useEffect(() => {
    applyInterfaceScale(settings.interfaceScale);
  }, [settings.interfaceScale]);

  useEffect(() => {
    const refreshVisibility = () => setAttentionVisibilityVersion((version) => version + 1);
    document.addEventListener("visibilitychange", refreshVisibility);
    window.addEventListener("focus", refreshVisibility);
    window.addEventListener("blur", refreshVisibility);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisibility);
      window.removeEventListener("focus", refreshVisibility);
      window.removeEventListener("blur", refreshVisibility);
    };
  }, []);

  const request = useCallback(
    (command: CommandWithoutId) =>
      sendCommand(withRequestId(command)),
    [sendCommand],
  );
  const updateEverything = useStableController(useUpdateEverything({
    statuses: providerMaintenance.statuses,
    operations: providerMaintenance.operations,
    appStatus: appUpdate.status,
    request,
  }));
  const project = useMemo(
    () => activeWorkspaceProject(connection.snapshot),
    [connection.snapshot],
  );
  const conversationProjection = useStableController(
    useConversationProjection({
      snapshot: connection.snapshot,
      status: connection.status,
      request,
      subscribe: connection.subscribe,
      autoOpenPlan: settings.autoOpenPlan,
      onOpenPlan: (conversationId) => {
        if (conversationId === connection.snapshot?.activeConversationId) {
          sceneSetActiveTool("plan");
        }
      },
      onTerminal: () => setGitRefreshVersion((version) => version + 1),
    }),
  );
  const {
    conversation,
    detail: conversationDetail,
    detailState: conversationDetailState,
    refreshDetail,
    messages,
    plans,
  } = conversationProjection;
  const authProvider = useMemo(
    () => connection.snapshot?.providers.find(({ id }) => id === authProviderId) ?? null,
    [authProviderId, connection.snapshot?.providers],
  );
  const planSteps = usePlanSteps(
    plans,
    messages,
    conversation?.status ?? "idle",
    conversationProjection.streaming,
    runningTurnPlanMode(conversationProjection.turns, conversation?.interactionMode ?? null, conversationProjection.latestTurnSummary?.id ?? null),
  );

  const {
    run,
    openProjectPath,
    sendMessageToConversation,
    compactConversation: compactConversationById,
    compactAndSendToConversation,
    refreshUsage,
    runQueueCommand,
    runLimitResetCommand,
    loadBackgroundTasks,
    updateConversationById,
    sendingConversationIds,
  } = useAppRuntimeActions({
    sendCommand,
    refreshDetail,
    setBusyAction,
    setActionError,
  });
  const enqueueWorkspaceAuthority = useAsyncOperationQueue();
  const selectionCommandQueue = useWorkspaceAuthorityCommandQueue(
    run,
    connection.snapshot,
    enqueueWorkspaceAuthority,
  );
  const conversationCreateQueue = useAuthoritativeConversationCreateQueue(run, connection.snapshot, enqueueWorkspaceAuthority);
  const runUserCommand = useCallback((
    key: string,
    command: CommandWithoutId,
    options?: { reportError?: boolean },
  ) => {
    if (!commandMayChangeWorkspaceAuthority(command)) {
      return run(key, command, options);
    }
    conversationSelectionGenerationRef.current += 1;
    return selectionCommandQueue(key, command);
  }, [run, selectionCommandQueue]);
  const sendMessageWithWorkspaceAuthority = useCallback((
    ...args: Parameters<typeof sendMessageToConversation>
  ): ReturnType<typeof sendMessageToConversation> => {
    const activate = args[4] !== false;
    if (!activate) return sendMessageToConversation(...args);
    conversationSelectionGenerationRef.current += 1;
    return enqueueWorkspaceAuthority(
      () => sendMessageToConversation(...args),
    );
  }, [enqueueWorkspaceAuthority, sendMessageToConversation]);
  const selectConversationCommand = useCallback((
    key: string,
    conversationId: string,
    isCurrent?: () => boolean,
  ) => selectionCommandQueue(key, {
    type: "conversation.select",
    payload: { conversationId },
  }, isCurrent), [selectionCommandQueue]);
  const draftConversation = useDraftConversation({
    snapshot: connection.snapshot,
    settings,
    run,
    runNavigationCommand: runUserCommand,
    sendMessage: sendMessageWithWorkspaceAuthority,
    persistedConversationId: conversation?.id ?? null,
    updatePersistedConversation: updateConversationById,
    onMaterialized: transferDraftWorkspacePanel,
  });
  const workspaceLayout = useWorkspaceLayout(view, Boolean(project), {
    startupReady: Boolean(connection.snapshot),
    workspaceId: project
      ? `${project.id}:${view === "workspace" && draftConversation.conversation?.projectId === project.id
        ? draftConversation.layoutConversationId
        : connection.snapshot?.activeConversationId ?? "draft"}`
      : null,
  });
  const {
    sidebarOpen,
    setSidebarOpen,
    setSidebarCollapsed,
    mobileNavigation,
  } = workspaceLayout;
  const primaryPaneLayout = useConversationPaneLayout(
    connection.snapshot?.activeConversationId ?? null,
  );
  const primarySceneLayout = splitActive
    ? primaryPaneLayout
    : workspaceLayout;
  const sceneActiveTool = primarySceneLayout.activeTool;
  const sceneSetActiveTool = primarySceneLayout.setActiveTool;
  const {
    globalChatActive,
    deactivateGlobalChat,
    exitGlobalChat,
    importProject: confirmProjectImport,
    navigateToView,
    openGlobalChat,
    openNoProjectChat,
    selectGlobalChatProject,
    selectProject,
    sendMessage,
  } = useProjectChatNavigation({
    project,
    projects: connection.snapshot?.projects ?? [],
    busyAction,
    draftConversation,
    selectionCommandQueue,
    conversationSelectionGenerationRef,
    clearSplitPanes: split.clearPinnedPanes,
    setSidebarOpen,
    setView,
    setActionError,
  });
  const settingsMode = useSettingsMode({ view, navigateToView });
  const { openSettings } = settingsMode;
  const composerProject = connection.snapshot?.projects.find(
    ({ id }) => id === draftConversation.conversation?.projectId,
  ) ?? project;
  const importProject = async (): Promise<void> => { if (!busyAction) setAddProjectOpen(true); };
  const updateConversation = draftConversation.updateConversation;
  const discardDraftConversation = draftConversation.discard;
  const selectedMaintenanceProviderId = (
    draftConversation.conversation ?? conversation
  )?.providerId as ProviderMaintenanceProviderId | undefined;
  const selectedMaintenanceStatus = selectedMaintenanceProviderId
    ? providerMaintenance.statuses.get(selectedMaintenanceProviderId) ?? null
    : null;
  const selectedMaintenanceOperation = selectedMaintenanceProviderId
    ? providerMaintenance.operations.get(selectedMaintenanceProviderId) ?? null
    : null;
  const workflowConversation = agentWorkflowTargetConversation(
    conversation,
    draftConversation.conversation,
  );
  const draftSkills = useDraftSkills({
    draft: draftConversation.conversation,
    status: connection.status,
    request,
  });
  const agentWorkflows = useStableController(useAgentWorkflows({
    conversationId: workflowConversation?.id ?? null,
    routeIdentity: agentWorkflowRouteIdentity(workflowConversation, project),
    status: connection.status,
    request,
    subscribe: connection.subscribe,
  }));
  const { judgeNotices: duoJudgeNotices, ...multiSpawn } = useMultiSpawn({
    snapshot: connection.snapshot,
    settings,
    run,
    request,
    selectConversationCommand,
    workspaceVisible: view === "workspace",
    splitConversationId,
    splitConversationIds: split.splitConversationIds,
    detachedConversationIds: detachedChats.conversationIds,
    splitSelectionTransitionsRef,
    updateSplitConversationId,
    showWorkspace: () => setView("workspace"),
    closeSidebar: () => setSidebarOpen(false),
    focusWorkspace: () => window.requestAnimationFrame(() => document.getElementById("main-workspace")?.focus({ preventScroll: true })),
    discardDraftConversation,
    setActionError,
    startupSweep: connection.status === "online",
  });
  const workspaceToolsUnavailableReason = draftWorkspaceToolsUnavailableReason(draftConversation.requiresWorkspaceMaterialization);
  const workspaceToolsUnavailable = Boolean(workspaceToolsUnavailableReason);
  useEffect(() => {
    if (workspaceToolsUnavailable) forgetWorkspaceBoundLastTool(window.localStorage);
  }, [workspaceToolsUnavailable]);
  const workspaceTools = useStableController(
    useWorkspaceTools({
      enabled: !workspaceToolsUnavailable,
      project: composerProject,
      conversation: draftConversation.conversation ? draftConversation.workspaceConversation : conversation,
      detail: draftConversation.conversation ? null : conversationDetail,
      online: connection.status === "online",
      ignoreWhitespace: settings.ignoreWhitespace,
      confirmDestructiveActions: settings.confirmDestructiveActions,
      refreshVersion: gitRefreshVersion,
      request,
      run,
      subscribe: connection.subscribe,
      setActionError,
      setActiveTool: sceneSetActiveTool,
      onBranchChanged: refreshGit,
      loadGitStatusOnMount: !workspaceToolsUnavailable,
      loadGitOnMount:
        !workspaceToolsUnavailable
        && (
          sceneActiveTool === "changes"
          || sceneActiveTool === "files"
        ),
      gitStatusOnly: sceneActiveTool === "files",
      loadFilesOnMount:
        !workspaceToolsUnavailable && sceneActiveTool === "files",
    }),
  );
  const backendProfileActions = useStableController(
    useBackendProfiles({ request, run }),
  );
  const browserWorkspaceVisible = view === "workspace" && detachedChats.ready;
  const desktopTools = useStableController(
    useDesktopTools({
      setActionError,
      previewOwnerId: "primary",
      previewContextId: browserWorkspaceVisible && conversation
        && !suppressedMainConversationIds.has(conversation.id)
        && !detachedChats.conversationIds.has(conversation.id)
        ? conversation.id
        : null,
    }),
  );
  const {
    gitStatus,
    branches,
    reviewStates,
    loadGit,
    loadBranches,
    mutateBranch,
    commit,
    projectActions,
  } = workspaceTools;
  const attentionObstructed = workspaceAttentionObstructed({
    paletteOpen, commitDialogOpen,
    dailyWorkOpen,
    authProviderOpen: authProviderId !== null,
    multiSpawnOpen: multiSpawn.open,
    mobileSidebarOpen: mobileNavigation && sidebarOpen,
    helpOpen,
  });
  useMarkRunSeen({
    request,
    runs: connection.snapshot?.runs,
    conversationId: view === "workspace" ? conversation?.id ?? null : null,
    workspaceVisible: view === "workspace",
    latestContentVisible,
    obstructed: attentionObstructed,
    refresh: attentionVisibilityVersion,
  });

  // Navigation actions retain their identity across overlay state changes,
  // while dispatching against the latest workspace and draft ownership.
  const { selectConversation, selectMessage, openAssistantCitation } = useStableActions(useConversationNavigation({
    snapshot: connection.snapshot, conversation, splitConversation, detachedChats, exitGlobalChat,
    conversationSelectionGenerationRef, splitSelectionTransitionsRef,
    setSuppressedMainConversationIds, setSecondaryPaneFirst,
    selectConversationCommand, updateSplitConversationId, request, setActionError,
    extraSplitPanes: split.extraPanes,
  }));
  const openConversationInWindow = useCallback((
    nextConversation: Conversation,
  ): void => {
    setActionError(null);
    if (detachedChats.conversationIds.has(nextConversation.id)) {
      selectConversation(nextConversation);
      return;
    }
    const preparation = prepareComposerDetachment(nextConversation.id);
    if (preparation.status === "blocked") {
      setActionError(preparation.reason);
      return;
    }
    const wasSuppressed = suppressedMainConversationIds.has(
      nextConversation.id,
    );
    const splitOwner = splitOwnerOf(nextConversation.id);
    const pinnedOwner = splitOwner === "primary" ? null : splitOwner;
    const terminalIds = liveTerminalIdsForHandoff(
      nextConversation.projectId,
      nextConversation.id,
    );
    setSuppressedMainConversationIds((current) => {
      if (current.has(nextConversation.id)) return current;
      const next = new Set(current);
      next.add(nextConversation.id);
      return next;
    });
    if (pinnedOwner) setSplitPaneConversation(pinnedOwner, null);

    // Let React unmount the current composer before the second renderer owns it.
    void new Promise<number>((resolve) => requestAnimationFrame(resolve)).then(() => detachedChats.open({
      conversationId: nextConversation.id,
      title: detachedChatWindowTitle(nextConversation.title),
      draft: preparation.draft,
      terminalIds,
    })).catch((error: unknown) => {
      if (!wasSuppressed) {
        setSuppressedMainConversationIds((current) => {
          const next = new Set(current);
          next.delete(nextConversation.id);
          return next;
        });
      }
      if (pinnedOwner) setSplitPaneConversation(pinnedOwner, nextConversation.id);
      setActionError(error instanceof Error
        ? error.message
        : "The chat window could not be opened.");
    });
  }, [
    detachedChats,
    selectConversation,
    setSplitPaneConversation,
    splitOwnerOf,
    suppressedMainConversationIds,
  ]);
  const showConversationInMain = (conversationId: string): void => {
    setSuppressedMainConversationIds((current) => {
      if (!current.has(conversationId)) return current;
      const next = new Set(current);
      next.delete(conversationId);
      return next;
    });
  };
  const openConversationInSplit = (nextConversation: Conversation): void => {
    if (
      !conversation
      || nextConversation.id === conversation.id
      || nextConversation.archivedAt !== null
    ) {
      return;
    }
    if (detachedChats.conversationIds.has(nextConversation.id)) {
      selectConversation(nextConversation);
      return;
    }
    const owner = split.freeOwner;
    if (!owner || splitOwnerOf(nextConversation.id)) return;
    exitGlobalChat();
    showConversationInMain(nextConversation.id);
    if (owner === "secondary") updateSplitConversationId(nextConversation.id);
    else setSplitPaneConversation(owner, nextConversation.id);
    setView("workspace");
    setSidebarOpen(false);
  };
  const planConversationDrop = (conversationId: string, target: SplitPaneOwner, zones: readonly SplitDropZone[]): SplitDropPlan | null =>
    planSplitDrop(split.layout, splitOwnerOf(conversationId), target, zones, split.freeOwner);
  const dropConversationInSplit = (conversationId: string, plan: SplitDropPlan): void => {
    const dropped = connection.snapshot?.conversations.find(({ id }) => id === conversationId);
    if (!conversation || !dropped) return;
    if (plan.kind === "move" || plan.kind === "swap") {
      commitSplitLayout(applySplitDrop(split.layout, plan));
      return;
    }
    if (dropped.archivedAt !== null || detachedChats.conversationIds.has(dropped.id) || splitOwnerOf(dropped.id)) return;
    if (plan.kind === "replace" && plan.target === "primary") {
      selectConversation(dropped, { keepPaneOrder: true });
      return;
    }
    exitGlobalChat();
    showConversationInMain(dropped.id);
    const owner = plan.kind === "insert" ? plan.owner : plan.target;
    if (owner !== "primary") setSplitPaneConversation(owner, dropped.id);
    if (plan.kind === "insert") commitSplitLayout(applySplitDrop(split.layout, plan));
  };
  const primaryPreviewActions = useStableActions({
    activateContext: (
      activity: PreviewWorkspaceRun,
      tool: "preview",
    ): boolean => {
      const targetProject = connection.snapshot?.projects.find(
        ({ id }) => id === activity.projectId,
      );
      const targetConversation = activity.conversationId === null
        ? null
        : connection.snapshot?.conversations.find(
            ({ id, projectId: ownerProjectId }) =>
              id === activity.conversationId
              && ownerProjectId === activity.projectId,
          ) ?? null;
      if (!targetProject || (activity.conversationId && !targetConversation)) {
        return false;
      }
      if (targetConversation) {
        if (!openLineageAware(targetConversation, connection.snapshot, selectConversation)) return false;
      } else selectProject(targetProject);
      setView("workspace");
      setSidebarOpen(false);
      sceneSetActiveTool(tool);
      return true;
    },
  });
  const activityActions = useStableController(
    useActivityActions({
      project,
      conversationId: conversation?.id ?? null,
      run,
      openTerminal: primarySceneLayout.openTerminal,
      setActionError,
      activateContext: primaryPreviewActions.activateContext,
      navigatePreview: desktopTools.navigatePreview,
      focusPreview: focusPrimaryPreview,
    }),
  );
  const {
    runProjectAction,
    openWorkspaceRunPreview: openPrimaryWorkspaceRunPreview,
    acknowledgeActivity,
    dismissActivity,
  } = activityActions;
  const pendingNewChatDraftRef = useRef<PendingNewChatDraft | null>(null);
  useEffect(() => {
    const pending = pendingNewChatDraftRef.current;
    if (!pending) return;
    const target = newChatDraftTarget(connection.snapshot, pending);
    if (!target) return;
    pendingNewChatDraftRef.current = null;
    deliverNewChatDraft(target, pending.text);
  }, [connection.snapshot]);
  const createConversation = (
    targetProject: Project | null = composerProject,
    location: NewConversationLocation = { kind: "defaults" },
    options: { draft?: string; group?: ConversationGroup } = {},
  ) => {
    if (!targetProject) { openNoProjectChat(); return; }
    if (!connection.snapshot) return;
    deactivateGlobalChat();
    const pendingDraft = options.draft?.trim()
      ? pendingNewChatDraft(connection.snapshot, targetProject.id, options.draft)
      : null;
    pendingNewChatDraftRef.current = pendingDraft;
    const payload = defaultConversationPayloadForProject(
      connection.snapshot,
      settings,
      targetProject.id,
      location,
    );
    const creationGeneration = ++conversationSelectionGenerationRef.current;
    void conversationCreateQueue("conversation.create", {
      type: "conversation.create",
      payload: options.group ? { ...payload, group: options.group } : payload,
    })
      .then(() => {
        if (
          creationGeneration === conversationSelectionGenerationRef.current
        ) {
          discardDraftConversation();
          setView("workspace");
          setSidebarOpen(false); focusNewChatComposer();
        }
      })
      .catch((error: unknown) => {
        if (pendingNewChatDraftRef.current === pendingDraft) pendingNewChatDraftRef.current = null;
        if (creationGeneration === conversationSelectionGenerationRef.current) {
          setActionError(error instanceof Error ? error.message : "The new chat could not be created.");
        }
      });
  };
  useLaunchRequests({
    ready: Boolean(connection.snapshot),
    projects: connection.snapshot?.projects ?? [],
    openProject: (target) => createConversation(target),
    addProject: (path) => confirmProjectImport({ path }).catch((error: unknown) => {
      setActionError(error instanceof Error ? error.message : "The project could not be added.");
    }),
  });
  useGlobalShortcuts({
    keybindings: settings.keybindings,
    createConversation: () => createConversation(),
    mobileNavigation, suspended: multiSpawn.open || dailyWorkOpen,
    toggleTerminal: primarySceneLayout.toggleTerminal,
    openSurfaceChooser: () => {
      if (view !== "workspace" || !composerProject || globalChatActive) return;
      openPanelSurfaceChooser(document, panelShortcutOrigin(document, document.activeElement), () => {
        if (primarySceneLayout.panel.isOpen) return false;
        primarySceneLayout.toggleWorkspaceTools();
        return true;
      });
    },
    toggleSettings: settingsMode.toggleSettings,
    setPaletteOpen,
    setSidebarCollapsed,
    setSidebarOpen,
    openTasks: () => {
      setTasksFocusAddRequest((request) => request + 1);
      if (view !== "tasks") navigateToView("tasks");
    },
  });
  useSnapshotQueue(setActionError, {
    hasChat: Boolean(conversation || draftConversation.conversation),
    show: () => { navigateToView("workspace"); setSidebarOpen(false); },
    start: () => createConversation(),
  });
  const respondToApproval = async (request: AgentApprovalRequest, decision: AgentApprovalDecision) => {
    await run("agent.approval.respond", {
      type: "agent.approval.respond",
      payload: { conversationId: request.conversationId, requestId: request.id, decision },
    });
  };
  const respondToInput = async (request: AgentInputRequest, answers: Record<string, string[]>) => {
    await run("agent.input.respond", {
      type: "agent.input.respond",
      payload: { conversationId: request.conversationId, requestId: request.id, answers },
    });
  };
  const updateSettings = async (updates: AppSettingsUpdate): Promise<void> => {
    await run("settings.update", {
      type: "settings.update",
      payload: updates,
    });
  };

  const chooseCodexBinary = async (): Promise<void> => {
    const path = await window.inertia.selectCodexExecutable();
    if (path) await updateSettings({ codexBinaryPath: path });
  };
  const refreshProvider = useCallback((providerId?: ProviderId) => {
    void run("provider.refresh", {
      type: "provider.refresh",
      payload: providerId ? { providerId } : {},
    }).catch(() => undefined);
  }, [run]);
  const connectProvider = useCallback((
    providerId: ProviderId,
    method: ProviderAuthMethod = "account",
  ) => setAuthRequest({ providerId, method }), []);
  const closeProviderAuth = useCallback(() => setAuthRequest(null), []);
  const openProviderSetup = useCallback((_providerId: ProviderId) => {
    openSettings({ section: "agents" });
  }, [openSettings]);
  const openBackendSetup = useCallback((profileId: string, profilePanel?: SettingsProfilePanel) => {
    openSettings({
      section: "agents",
      anchor: "model-backends",
      profileId,
      ...(profilePanel ? { profilePanel } : {}),
    });
  }, [openSettings]);
  const openProjectSettings = useCallback((projectId: string) => {
    openSettings({ section: "projects", projectId });
  }, [openSettings]);
  const openSettingsSection = useCallback((section: SettingsSection) => {
    openSettings({ section });
  }, [openSettings]);

  const visibleError = actionError ?? connectionToastError(connection);
  useDiagnosticNavigation(
    connection.snapshot?.conversations,
    connection.status === "online",
    selectConversation,
    () => { setView("workspace"); setSidebarOpen(false); },
    openSettings,
    setActionError,
  );
  const visibleConversationDetailState = conversationDetailState?.conversationId === conversation?.id
    ? conversationDetailState
    : null;
  const detailLoading = Boolean(
    conversation
    && (!visibleConversationDetailState || visibleConversationDetailState.state === "loading"),
  );
  const platform = window.inertia?.getPlatform() ?? "unknown";
  const turnSceneActions = createWorkspaceTurnActions({
    conversation,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    run,
    loadGit: workspaceTools.loadGit,
    openTurnDiff: workspaceTools.openTurnDiff,
    compareTurnArtifacts: workspaceTools.compareTurnArtifacts,
  });
  const workspaceSceneActions = useStableActions({
      importProject,
      selectGlobalChatProject,
      createConversation,
      sendMessage,
      compactConversation: async (instruction?: string) => {
        if (!conversation) {
          throw new Error("This chat is not ready to compact.");
        }
        return await compactConversationById(conversation.id, instruction);
      },
      compactAndSendMessage: activeChatCompactAndSend(conversation?.id ?? null, compactAndSendToConversation),
      listSkills: agentWorkflows.listSkills,
      listProviderCommands: agentWorkflows.listProviderCommands,
      previewProviderCommands: agentWorkflows.previewProviderCommands,
      setGoal: agentWorkflows.setGoal,
      clearGoal: agentWorkflows.clearGoal,
      respondToApproval,
      respondToInput,
      updateConversation,
      updateSettings,
      setUsageDisplayMode: (usageDisplayMode: UsageDisplayMode) => {
        void updateSettings({ usageDisplayMode }).catch(() => undefined);
      },
      clearPromptContext: () => workspaceTools.setPendingDiffContext(null),
      chooseCodexBinary,
      refreshProvider,
      refreshUsage,
      connectProvider,
      openProviderSetup,
      openBackendSetup,
      openSettings: (target?: SettingsTarget) => openSettings(target),
      openConversation: (conversationId: string) => {
        const target = connection.snapshot?.conversations.find(({ id }) => id === conversationId);
        if (!target || target.archivedAt !== null) return false;
        if (!openLineageAware(target, connection.snapshot, selectConversation)) return false;
        setView("workspace");
        return true;
      },
      openProjectPath,
      followUpSubagent: (trace: SubagentTrace) => {
        if (conversation && requestSubagentFollowUp(conversation.id, trace, conversationProjection.turns) === "unavailable") {
          setActionError(SUBAGENT_FOLLOW_UP_UNAVAILABLE);
        }
      },
      ...turnSceneActions,
      stopSubagent: async (trace: SubagentTrace) => {
        try {
          await turnSceneActions.stopSubagent(trace);
        } catch (error) {
          setActionError(error instanceof Error
            ? error.message
            : "The delegated task could not be stopped.");
          throw error;
        }
      },
      run,
      runConversationContextCommand: draftConversation.runConversationContextCommand,
      runQueueCommand,
      runLimitResetCommand,
      loadBackgroundTasks,
  });
  const workspaceOptions = useConversationWorkspaceOptions({
    connection,
    projection: conversationProjection,
    draftConversation: draftConversation.conversation,
    project: composerProject,
    workspaceToolsUnavailable,
  });
  const workspaceScene = useMemo(() => createWorkspaceSceneModel({
    view: view === "settings" ? "settings" : "workspace",
    settingsTarget: settingsMode.settingsRoute.target,
    onSettingsNavigate: openSettings,
    settings,
    busyAction,
    project: composerProject,
    draftConversation: draftConversation.conversation,
    workspaceToolsUnavailable,
    globalChatActive,
    connection,
    providerMaintenance,
    projection: conversationProjection,
    layout: primarySceneLayout,
    workspaceTools,
    backendProfileActions,
    desktopTools,
    activityActions,
    appUpdate,
    planSteps,
    workflow: agentWorkflows,
    draftSkills,
    detailLoading,
    selectedMaintenanceStatus,
    selectedMaintenanceOperation,
    workspaceOptions,
    actions: workspaceSceneActions,
    setActionError,
    setLatestContentVisible,
  }), [
    activityActions,
    appUpdate,
    backendProfileActions,
    workspaceOptions,
    busyAction,
    connection,
    conversationProjection,
    desktopTools,
    detailLoading,
    draftConversation.conversation,
    globalChatActive,
    planSteps,
    agentWorkflows,
    draftSkills,
    composerProject,
    providerMaintenance,
    selectedMaintenanceOperation,
    selectedMaintenanceStatus,
    settings,
    settingsMode.settingsRoute.target,
    openSettings,
    view,
    primarySceneLayout,
    workspaceSceneActions,
    workspaceTools,
    workspaceToolsUnavailable,
  ]);
  const splitPanes = useSplitPaneScenes({
    split,
    shared: {
      snapshotProjects: connection.snapshot?.projects ?? [],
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
      actions: {
        importProject,
        createConversation,
        respondToApproval,
        respondToInput,
        updateSettings,
        chooseCodexBinary,
        refreshProvider,
        refreshUsage,
        connectProvider,
        openProviderSetup,
        openBackendSetup,
        openSettings: (target?: SettingsTarget) => openSettings(target),
        openProjectPath,
        sendMessageToConversation,
        compactConversation: compactConversationById,
        compactAndSendToConversation,
        runQueueCommand,
        runLimitResetCommand,
        loadBackgroundTasks,
        updateConversationById,
      },
      sendingConversationIds,
      onTerminal: refreshGit,
      attentionObstructed,
      attentionVisibilityVersion,
    },
    visible: browserWorkspaceVisible,
    conversation,
    project,
    primaryLayout: primaryPaneLayout,
    openConversationInWindow,
    openPrimaryWorkspaceRunPreview,
    openInMainView: workspaceSceneActions.openConversation,
  });
  const openWorkspaceRunPreview = splitPanes.openWorkspaceRunPreview;
  const primaryConversationSuppressed = Boolean(
    conversation && (
      suppressedMainConversationIds.has(conversation.id)
      || detachedChats.conversationIds.has(conversation.id)
    ),
  );
  const primaryChatDetached = primaryConversationSuppressed && !draftConversation.conversation;
  useDockedTerminalOpen(
    detachedChats,
    view === "workspace" && !primaryChatDetached ? conversation?.id ?? null : null,
    primarySceneLayout.openTerminal,
  );
  const visibleWorkspaceScene = usePrimaryWorkspaceScene({
    scene: workspaceScene,
    snapshot: connection.snapshot,
    conversation,
    project,
    drafting: Boolean(draftConversation.conversation),
    detached: primaryChatDetached,
    detachedWindowOpen: Boolean(conversation && detachedChats.conversationIds.has(conversation.id)),
    delegation: conversationProjection.detail?.delegation,
    agentTraces: conversationProjection.detail?.agentTraces,
    detailConversationId: conversationProjection.detail?.conversation.id,
    sendingConversationIds,
    splitScene: splitPanes.splitScene,
    visible: browserWorkspaceVisible,
    layout: primarySceneLayout,
    shared: splitPanes.shared,
    hostTools: workspaceTools,
    openInMainView: workspaceSceneActions.openConversation,
    openWorkspaceRunPreview,
    selectConversation,
    detachedConversationIds: detachedChats.conversationIds,
  });
  const watchers = useWatcherSurfaceController({
    snapshot: connection.snapshot,
    surface: "main",
    online: connection.status === "online",
    request,
    primaryConversationId: conversation?.id ?? null,
    visibleConversationIds: split.splitConversationIds,
    detachedConversationIds: detachedChats.conversationIds,
    selectConversation,
    openConversationInSplit,
  });
  const libraryRequest = useCallback(
    (command: CommandWithoutId) => run(command.type, command, { passive: true, reportError: false }),
    [run],
  );
  const libraryAnswers = useMemo<LibraryAnswerController>(() => ({
    library: connection.snapshot?.library ?? null,
    savedByMessageId: savedAnswersByMessage(connection.snapshot?.library),
    online: connection.status === "online",
    request: libraryRequest,
    onError: setActionError,
  }), [connection.snapshot?.library, connection.status, libraryRequest]);
  const layoutUsage = useMemo(
    () => ({ status: connection.status, request }),
    [connection.status, request],
  );
  const layoutProviderAuth = useMemo(() => ({
    provider: authProvider,
    method: authRequest?.method ?? "account",
    status: connection.status,
    theme: settings.theme,
    colorTheme: settings.colorTheme,
    fontSize: settings.terminalFontSize,
    sendCommand,
    subscribe: connection.subscribe,
    onClose: closeProviderAuth,
  }), [
    authProvider,
    authRequest?.method,
    closeProviderAuth,
    connection.status,
    connection.subscribe,
    sendCommand,
    settings.colorTheme,
    settings.terminalFontSize,
    settings.theme,
  ]);
  const layoutCallbacks = useStableActions({
    setView: navigateToView,
    run: runUserCommand,
    importProject,
    openGlobalChat,
    openNoProjectChat,
    selectProject,
    selectConversation,
    selectMessage: (hit: MessageSearchHit, signal?: AbortSignal) =>
      selectMessage(hit, () => setView("workspace"), signal),
    openLibraryAnswer: (target: MessageSearchTarget) =>
      selectMessage(target, () => setView("workspace"), undefined, LIBRARY_NAVIGATION_COPY),
    openConversationInSplit,
    openConversationInWindow,
    closeConversationSplit: (target: Conversation) => {
      const owner = splitOwnerOf(target.id);
      if (owner) closeSplitPane(owner);
    },
    planConversationDrop,
    dropConversationInSplit,
    openProviderSetup,
    openBackendSetup,
    openProjectSettings,
    openSettingsSection,
    openSettings,
    closeSettings: settingsMode.closeSettings,
    createConversation,
    updateSettings,
    openProjectPath,
    loadBranches,
    mutateBranch,
    mutateRemote: workspaceTools.mutateRemote,
    loadGit: () => loadGit({ authoritative: true }),
    refreshGitStatus: () => {
      void loadGit({ scope: "status" }).catch(() => undefined);
    },
    commit,
    runProjectAction,
    acknowledgeActivity,
    dismissActivity,
  });
  const mainWindowTargetActions = useStableActions({
    selectConversation, createConversation, openSettings, connectProvider, openBackendSetup, reportUnavailable: setActionError,
    openAssistantCitation: (citation: AssistantCitation, origin: string) => void openAssistantCitation(citation, origin, undefined, () => setView("workspace")),
  });
  const openCitationAcrossChats = useCallback<OpenAssistantCitationAcrossChats>((citation, origin, openInPane) => {
    void openAssistantCitation(citation, origin, openInPane, () => setView("workspace"));
  }, [openAssistantCitation, setView]);
  const multiSpawnActions = useStableActions({
    openDialog: multiSpawn.openDialog,
    closeDialog: multiSpawn.closeDialog,
    submit: multiSpawn.submit,
    recheckRecovery: multiSpawn.recheckRecovery,
    acknowledgeRecovery: multiSpawn.acknowledgeRecovery,
    retryComparison: multiSpawn.retryComparison,
    cancelComparison: multiSpawn.cancelComparison,
    openJudge: multiSpawn.openJudge,
  });
  const layoutMultiSpawn = useStableController({
    ...multiSpawn,
    ...multiSpawnActions,
  });
  const layoutActions = useMemo(() => ({
    ...layoutCallbacks,
    loadCommitReview: workspaceTools.loadCommitReview,
    discardCommitReview: workspaceTools.discardCommitReview,
    commitReviewRevision: workspaceTools.commitReviewRevision,
  }), [
    layoutCallbacks,
    workspaceTools.commitReviewRevision,
    workspaceTools.discardCommitReview,
    workspaceTools.loadCommitReview,
  ]);

  if (!detachedChats.ready) {
    return (
      <main className="app-startup-loading" aria-busy="true">
        <LoadingMark label="Restoring chat windows" />
      </main>
    );
  }

  return (
    <CursorSdkContext.Provider value={layoutProviderAuth}>
    <UsageLimitsProvider request={request} status={connection.status}>
    <WorkingIndicatorProvider settings={settings.workingIndicator}>
    <TimelineRuntimeProviders status={connection.status} request={request}>
    <DuoJudgeNoticeContext.Provider value={duoJudgeNotices}>
    <LibraryAnswerContext.Provider value={libraryAnswers}>
    <AssistantCitationAppNavigationContext.Provider value={openCitationAcrossChats}>
    <Suspense fallback={null}><DialogPresence open={addProjectOpen}><AddProjectDialog onClose={() => setAddProjectOpen(false)} onImport={confirmProjectImport} /></DialogPresence></Suspense>
    <WatcherContext.Provider value={watchers.surface}>
    <WatcherAttachHost target={watchers.attach.target} snapshot={connection.snapshot} settings={settings} request={request}
      onClose={watchers.attach.close} onAttached={watchers.attach.attached}
      onOpenProviderSetup={openProviderSetup} onOpenBackendSetup={openBackendSetup} />
    <SidebarGroupActionsProvider snapshot={connection.snapshot} run={run} createConversation={createConversation}>
    <SidebarProfilesProvider platform={platform} snapshot={connection.snapshot} run={run}>
    <RuntimeConnectionProvider connection={connection}>
    <AppLayout
      platform={platform} documentActive={documentActive} documentVisible={documentVisible}
      settings={settings} connection={connection} appUpdate={appUpdate} updateEverything={updateEverything}
      providerQuotaNotices={providerQuotaNotices} workspaceLayout={workspaceLayout}
      view={view} setView={layoutCallbacks.setView}
      busyAction={busyAction} visibleError={visibleError} setActionError={setActionError}
      commitDialogOpen={commitDialogOpen} setCommitDialogOpen={setCommitDialogOpen}
      dailyWorkOpen={dailyWorkOpen} setDailyWorkOpen={setDailyWorkOpen}
      paletteOpen={paletteOpen} setPaletteOpen={setPaletteOpen}
      tasksFocusAddRequest={tasksFocusAddRequest} setTasksFocusAddRequest={setTasksFocusAddRequest}
      project={composerProject}
      conversation={conversation}
      headerConversation={draftConversation.conversation ?? conversation}
      splitConversationIds={split.splitConversationIds}
      splitViewFull={!split.freeOwner}
      detachedConversationIds={detachedChats.conversationIds}
      mainWindowTargetActions={mainWindowTargetActions}
      detachedChatLimitReached={detachedChats.atLimit}
      conversationSuppressedInMain={primaryConversationSuppressed}
      scenePanel={primarySceneLayout}
      workspaceToolsUnavailableReason={primaryChatDetached ? DETACHED_CHAT_TOOLS_REASON : workspaceToolsUnavailableReason}
      gitStatus={gitStatus}
      branches={branches} branchesLoading={workspaceTools.branchesLoading} branchesError={workspaceTools.branchesError}
      projectActions={projectActions}
      reviewStates={reviewStates}
      multiSpawn={layoutMultiSpawn}
      scene={visibleWorkspaceScene}
      usage={layoutUsage}
      providerAuth={layoutProviderAuth}
      actions={layoutActions}
    />
    </RuntimeConnectionProvider>
    </SidebarProfilesProvider>
    </SidebarGroupActionsProvider>
    </WatcherContext.Provider>
    </AssistantCitationAppNavigationContext.Provider>
    </LibraryAnswerContext.Provider>
    </DuoJudgeNoticeContext.Provider>
    </TimelineRuntimeProviders>
    </WorkingIndicatorProvider>
    </UsageLimitsProvider>
    </CursorSdkContext.Provider>
  );
}
