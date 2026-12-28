import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { Project } from "@shared/contracts";
import type { AssistantCitation } from "@shared/assistant-citations";
import type { MessageSearchHit, MessageSearchTarget } from "@shared/message-search";
import { DEFAULT_QUOTA_WARNINGS } from "@shared/quota-warnings";

import { useAppUpdate } from "./app-update";
import type { AppView } from "./appView";
import "./detached-chat-workbench.css";
import { AppLayout } from "./components/AppLayout";
import { AssistantCitationAppNavigationContext, type OpenAssistantCitationAcrossChats } from "./components/citations/AssistantCitationNavigation";
import { CursorSdkContext } from "./components/cursor-sdk/CursorSdkContext";
import { DialogPresence } from "./components/DialogPresence";
import { DuoJudgeNoticeContext } from "./components/DuoJudgeNoticeContext";
import { LIBRARY_NAVIGATION_COPY, LibraryAnswerContext } from "./components/library/LibraryAnswerContext";
import { useLibraryAnswers } from "./components/library/useLibraryAnswers";
import { TimelineRuntimeProviders } from "./components/response-timeline/TimelineRuntimeProviders";
import { connectionToastError, RuntimeConnectionProvider } from "./components/RuntimeConnectionStatus";
import { SidebarGroupActionsProvider } from "./components/sidebar/SidebarGroupActions";
import { SidebarProfilesContext, useSidebarProfilesController } from "./components/sidebar/SidebarProfiles";
import { LoadingMark } from "./components/ui";
import { UsageLimitsProvider } from "./components/usage-limits-context";
import { WatcherAttachHost } from "./components/watcher/WatcherAttachHost";
import { WatcherContext } from "./components/watcher/watcherContext";
import { WorkingIndicatorProvider } from "./components/working-indicator/WorkingIndicatorContext";
import { createPaneActions } from "./components/workspace-scene/paneActions";
import { conversationDetailLoading, conversationMaintenance } from "./components/workspace-scene/sceneConversationState";
import { usePrimarySceneActions } from "./components/workspace-scene/usePrimarySceneActions";
import { usePrimaryWorkspaceScene } from "./components/workspace-scene/usePrimaryWorkspaceScene";
import { useWorkspaceSceneModel } from "./components/workspace-scene/useWorkspaceSceneModel";
import { agentWorkflowRouteIdentity, agentWorkflowTargetConversation, useAgentWorkflows } from "./hooks/useAgentWorkflows";
import { useAppearanceSync } from "./hooks/useAppearanceSync";
import { useAppOverlays } from "./hooks/useAppOverlays";
import { useAppRuntimeActions } from "./hooks/useAppRuntimeActions";
import { useAttentionVisibilityVersion } from "./hooks/useAttentionVisibilityVersion";
import { useBackendProfiles } from "./hooks/useBackendProfiles";
import { useConversationNavigation } from "./hooks/useConversationNavigation";
import { useConversationPaneLayout } from "./hooks/useConversationPaneLayout";
import { useConversationPlacement } from "./hooks/useConversationPlacement";
import { useConversationProjection } from "./hooks/useConversationProjection";
import { useConversationWorkspaceOptions } from "./hooks/useConversationWorkspaceOptions";
import { useDesktopTools } from "./hooks/useDesktopTools";
import { useDetachedChatWindows, useDockedTerminalOpen } from "./hooks/useDetachedChatWindows";
import { useDiagnosticNavigation } from "./hooks/useDiagnosticNavigation";
import { useDocumentPresence } from "./hooks/useDocumentPresence";
import { useDraftConversation } from "./hooks/useDraftConversation";
import { useDraftSkills } from "./hooks/useDraftSkills";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import { useInertiaConnection } from "./hooks/useInertiaConnection";
import { useLaunchRequests } from "./hooks/useLaunchRequests";
import { useMarkRunSeen } from "./hooks/useMarkRunSeen";
import { useMultiSpawn } from "./hooks/useMultiSpawn";
import { useNewChatCreation } from "./hooks/useNewChatCreation";
import { usePlanSteps } from "./hooks/usePlanSteps";
import { usePrimaryActivityActions } from "./hooks/usePrimaryActivityActions";
import { useProjectChatNavigation } from "./hooks/useProjectChatNavigation";
import { useProviderMaintenance } from "./hooks/useProviderMaintenance";
import { useProviderQuotaNotices } from "./hooks/useProviderQuotaNotices";
import { useProviderSignIn } from "./hooks/useProviderSignIn";
import { useSettingsMode } from "./hooks/useSettingsMode";
import { useSnapshotQueue } from "./hooks/useSnapshotQueue";
import { useSplitPanes } from "./hooks/useSplitPanes";
import { useSplitPaneScenes } from "./hooks/useSplitPaneScenes";
import { useStableActions, useStableController } from "./hooks/useStableController";
import { useSuppressedConversations } from "./hooks/useSuppressedConversations";
import { useUpdateEverything } from "./hooks/useUpdateEverything";
import { useWatcherSurfaceController } from "./hooks/useWatcherSurface";
import { useWorkspaceAuthority } from "./hooks/useWorkspaceAuthority";
import { transferDraftWorkspacePanel, useWorkspaceLayout } from "./hooks/useWorkspaceLayout";
import { useWorkspaceTools } from "./hooks/useWorkspaceTools";
import { withRequestId, type CommandWithoutId } from "./lib/runtimeCommands";
import { activeWorkspaceProject } from "./utils/activeWorkspaceProject";
import { workspaceAttentionObstructed } from "./utils/attentionVisibility";
import { cachedAppSettings } from "./utils/cachedSettings";
import { draftWorkspaceToolsUnavailableReason } from "./utils/draftWorkspaceAvailability";
import { openPanelSurfaceChooser, panelShortcutOrigin } from "./utils/globalShortcuts";
import { runningTurnPlanMode } from "./utils/planFromText";
import { forgetWorkspaceBoundLastTool } from "./utils/workspaceStartup";
import { lazySurface } from "./components/lazySurface";
import { failedDialog } from "./components/surfaceFailure";

const DETACHED_CHAT_TOOLS_REASON = "Unavailable while this chat is detached.";
const NO_PROJECTS: Project[] = [];
const AddProjectDialog = lazySurface(async () => ({ default: (await import("./components/AddProjectDialog")).AddProjectDialog }), failedDialog("Add project"));

export default function App(): React.JSX.Element {
  const connection = useStableController(useInertiaConnection());
  const { snapshot, status, sendCommand, subscribe } = connection;
  const online = status === "online";
  const projects = snapshot?.projects ?? NO_PROJECTS;
  const detachedChats = useDetachedChatWindows(snapshot, sendCommand);
  const appUpdate = useStableController(useAppUpdate());
  const providerQuotaNotices = useStableController(
    useProviderQuotaNotices(
      snapshot?.providers ?? [],
      snapshot?.settings.quotaWarnings ?? DEFAULT_QUOTA_WARNINGS,
    ),
  );
  const documentPresence = useDocumentPresence();
  const providerMaintenance = useStableController(useProviderMaintenance(snapshot, sendCommand, subscribe));
  const [view, setView] = useState<AppView>("workspace");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const overlays = useAppOverlays(view);
  const [latestContentVisible, setLatestContentVisible] = useState(false);
  const [gitRefreshVersion, setGitRefreshVersion] = useState(0);
  const refreshGit = useCallback(() => setGitRefreshVersion((version) => version + 1), []);
  const suppressed = useSuppressedConversations(detachedChats.conversationIds);
  const split = useSplitPanes({
    snapshot,
    detachedConversationIds: detachedChats.conversationIds,
    detachedReady: detachedChats.ready,
  });
  const settings = useMemo(() => snapshot?.settings ?? cachedAppSettings(), [snapshot?.settings]);
  useAppearanceSync(snapshot, settings);
  const attentionVisibilityVersion = useAttentionVisibilityVersion();
  const { signIn, signInRequested, connectProvider } = useProviderSignIn(connection, settings);

  const request = useCallback(
    (command: CommandWithoutId) => sendCommand(withRequestId(command)),
    [sendCommand],
  );
  const updateEverything = useStableController(useUpdateEverything({
    statuses: providerMaintenance.statuses,
    operations: providerMaintenance.operations,
    appStatus: appUpdate.status,
    request,
  }));
  const project = useMemo(() => activeWorkspaceProject(snapshot), [snapshot]);
  const conversationProjection = useStableController(
    useConversationProjection({
      snapshot: connection.snapshot,
      status: connection.status,
      request,
      subscribe: connection.subscribe,
      pendingInteractions: connection.pendingInteractions,
      autoOpenPlan: settings.autoOpenPlan,
      onOpenPlan: (conversationId) => {
        if (conversationId === snapshot?.activeConversationId) {
          sceneLayout.setActiveTool("plan");
        }
      },
      onTerminal: refreshGit,
    }),
  );
  const { conversation, detail } = conversationProjection;
  const planSteps = usePlanSteps(
    conversationProjection.plans,
    conversationProjection.messages,
    conversation?.status ?? "idle",
    conversationProjection.streaming,
    runningTurnPlanMode(conversationProjection.turns, conversation?.interactionMode ?? null, conversationProjection.latestTurnSummary?.id ?? null),
  );

  const runtime = useAppRuntimeActions({
    sendCommand,
    refreshDetail: conversationProjection.refreshDetail,
    setBusyAction,
    setActionError,
  });
  const { run } = runtime;
  const authority = useWorkspaceAuthority(runtime, snapshot);
  const draft = useDraftConversation({
    snapshot,
    settings,
    run,
    runNavigationCommand: authority.runUserCommand,
    sendMessage: authority.sendMessage,
    persistedConversationId: conversation?.id ?? null,
    updatePersistedConversation: runtime.updateConversationById,
    onMaterialized: transferDraftWorkspacePanel,
  });
  const draftConversation = draft.conversation;
  const workspaceLayout = useWorkspaceLayout(view, Boolean(project), {
    startupReady: Boolean(snapshot),
    workspaceId: project
      ? `${project.id}:${view === "workspace" && draftConversation?.projectId === project.id
        ? draft.layoutConversationId
        : snapshot?.activeConversationId ?? "draft"}`
      : null,
  });
  const { sidebarOpen, setSidebarOpen, mobileNavigation } = workspaceLayout;
  const showWorkspace = useCallback(() => {
    setView("workspace");
    setSidebarOpen(false);
  }, [setSidebarOpen]);
  const primaryPaneLayout = useConversationPaneLayout(snapshot?.activeConversationId ?? null);
  const sceneLayout = split.visibleOwners.length > 0 ? primaryPaneLayout : workspaceLayout;
  const { activeTool } = sceneLayout;
  const composerProject = projects.find(({ id }) => id === draftConversation?.projectId) ?? project;
  const platform = window.inertia?.getPlatform() ?? "unknown";
  const profiles = useSidebarProfilesController({ platform, snapshot, openProjectId: composerProject?.id ?? null, run });
  const { currentProjectId, scope } = profiles.workScope;
  const newChatProject = projects.find(({ id }) => id === currentProjectId) ?? null;
  const profileHasNoProject = scope.profile !== null && newChatProject === null;
  const chatNavigation = useProjectChatNavigation({
    project,
    newChatProject,
    projects,
    busyAction,
    draftConversation: draft,
    selectionCommandQueue: authority.selectionCommandQueue,
    conversationSelectionGenerationRef: authority.selectionGenerationRef,
    clearSplitPanes: split.clearPinnedPanes,
    setSidebarOpen,
    setView,
    setActionError,
  });
  const { globalChatActive, exitGlobalChat, navigateToView, openNoProjectChat, selectProject } = chatNavigation;
  const settingsMode = useSettingsMode({ view, navigateToView });
  const { openSettings, openProviderSetup, openBackendSetup } = settingsMode;
  const importProject = async (): Promise<void> => { if (!busyAction) overlays.setAddProjectOpen(true); };
  const workflowConversation = agentWorkflowTargetConversation(conversation, draftConversation);
  const draftSkills = useDraftSkills({ draft: draftConversation, status, request });
  const agentWorkflows = useStableController(useAgentWorkflows({
    conversationId: workflowConversation?.id ?? null,
    routeIdentity: agentWorkflowRouteIdentity(workflowConversation, project),
    status,
    request,
    subscribe,
  }));
  const { judgeNotices, ...multiSpawnController } = useMultiSpawn({
    snapshot,
    settings,
    run,
    request,
    selectConversationCommand: authority.selectConversationCommand,
    workspaceVisible: view === "workspace",
    splitConversationId: split.splitConversationId,
    splitConversationIds: split.splitConversationIds,
    detachedConversationIds: detachedChats.conversationIds,
    splitSelectionTransitionsRef: split.splitSelectionTransitionsRef,
    updateSplitConversationId: split.updateSplitConversationId,
    showWorkspace: () => setView("workspace"),
    closeSidebar: () => setSidebarOpen(false),
    focusWorkspace: () => window.requestAnimationFrame(() => document.getElementById("main-workspace")?.focus({ preventScroll: true })),
    discardDraftConversation: draft.discard,
    setActionError,
    startupSweep: online,
  });
  const multiSpawn = useStableController(multiSpawnController);
  const workspaceToolsUnavailableReason = draftWorkspaceToolsUnavailableReason(draft.requiresWorkspaceMaterialization);
  const workspaceToolsUnavailable = Boolean(workspaceToolsUnavailableReason);
  useEffect(() => {
    if (workspaceToolsUnavailable) forgetWorkspaceBoundLastTool(window.localStorage);
  }, [workspaceToolsUnavailable]);
  const workspaceTools = useStableController(
    useWorkspaceTools({
      enabled: !workspaceToolsUnavailable,
      project: composerProject,
      conversation: draftConversation ? draft.workspaceConversation : conversation,
      detail: draftConversation ? null : detail,
      online,
      ignoreWhitespace: settings.ignoreWhitespace,
      confirmDestructiveActions: settings.confirmDestructiveActions,
      refreshVersion: gitRefreshVersion,
      request,
      run,
      subscribe,
      setActionError,
      setActiveTool: sceneLayout.setActiveTool,
      onBranchChanged: refreshGit,
      loadGitStatusOnMount: !workspaceToolsUnavailable,
      loadGitOnMount: !workspaceToolsUnavailable && (activeTool === "changes" || activeTool === "files"),
      gitStatusOnly: activeTool === "files",
      loadFilesOnMount: !workspaceToolsUnavailable && activeTool === "files",
    }),
  );
  const backendProfileActions = useStableController(useBackendProfiles({ request, run }));
  const browserWorkspaceVisible = view === "workspace" && detachedChats.ready;
  const detachedWindowOpen = Boolean(conversation && detachedChats.conversationIds.has(conversation.id));
  const conversationSuppressedInMain = detachedWindowOpen
    || Boolean(conversation && suppressed.suppressedIds.has(conversation.id));
  const desktopTools = useStableController(
    useDesktopTools({
      setActionError,
      previewOwnerId: "primary",
      previewContextId: browserWorkspaceVisible && conversation && !conversationSuppressedInMain
        ? conversation.id
        : null,
    }),
  );
  const attentionObstructed = workspaceAttentionObstructed({
    paletteOpen: overlays.paletteOpen,
    commitDialogOpen: overlays.commitDialogOpen,
    dailyWorkOpen: overlays.dailyWorkOpen,
    authProviderOpen: signInRequested,
    multiSpawnOpen: multiSpawn.open,
    mobileSidebarOpen: mobileNavigation && sidebarOpen,
    helpOpen: overlays.helpOpen,
  });
  useMarkRunSeen({
    request,
    runs: snapshot?.runs,
    conversationId: view === "workspace" ? conversation?.id ?? null : null,
    workspaceVisible: view === "workspace",
    latestContentVisible,
    obstructed: attentionObstructed,
    refresh: attentionVisibilityVersion,
  });

  // Navigation actions retain their identity across overlay state changes,
  // while dispatching against the latest workspace and draft ownership.
  const { selectConversation, selectConversationInMain, selectMessage, openAssistantCitation } = useStableActions(useConversationNavigation({
    snapshot, conversation, splitConversation: split.splitConversation, detachedChats, exitGlobalChat,
    conversationSelectionGenerationRef: authority.selectionGenerationRef,
    splitSelectionTransitionsRef: split.splitSelectionTransitionsRef,
    showInMain: suppressed.showInMain, setSecondaryPaneFirst: split.setSecondaryPaneFirst,
    selectConversationCommand: authority.selectConversationCommand,
    updateSplitConversationId: split.updateSplitConversationId, request, setActionError,
    extraSplitPanes: split.extraPanes,
  }));
  const conversationPlacement = useConversationPlacement({
    snapshot,
    conversation,
    detachedChats,
    split,
    suppressed,
    selectConversation,
    exitGlobalChat,
    showWorkspace,
    setActionError,
  });
  const activityActions = usePrimaryActivityActions({
    snapshot,
    project,
    conversation,
    layout: sceneLayout,
    run,
    navigatePreview: desktopTools.navigatePreview,
    selectProject,
    selectConversation,
    showWorkspace,
    setActionError,
  });
  const createConversation = useNewChatCreation({
    snapshot,
    settings,
    project: newChatProject,
    authority,
    deactivateGlobalChat: chatNavigation.deactivateGlobalChat,
    startWithoutTarget: profileHasNoProject ? overlays.chooseNewChatProject : openNoProjectChat,
    discardDraft: draft.discard,
    showWorkspace,
    setActionError,
  });
  useLaunchRequests({
    ready: Boolean(snapshot),
    projects,
    openProject: (target) => createConversation(target),
    addProject: (path) => chatNavigation.importProject({ path }).catch((error: unknown) => {
      setActionError(error instanceof Error ? error.message : "The project could not be added.");
    }),
  });
  useGlobalShortcuts({
    keybindings: settings.keybindings,
    createConversation: () => createConversation(),
    mobileNavigation, suspended: multiSpawn.open || overlays.dailyWorkOpen,
    toggleTerminal: sceneLayout.toggleTerminal,
    openSurfaceChooser: () => {
      if (view !== "workspace" || !composerProject || globalChatActive) return;
      openPanelSurfaceChooser(document, panelShortcutOrigin(document, document.activeElement), () => {
        if (sceneLayout.panel.isOpen) return false;
        sceneLayout.toggleWorkspaceTools();
        return true;
      });
    },
    toggleSettings: settingsMode.toggleSettings,
    setPaletteOpen: overlays.setPaletteOpen,
    setSidebarCollapsed: workspaceLayout.setSidebarCollapsed,
    setSidebarOpen,
    openTasks: () => {
      overlays.setTasksFocusAddRequest((current) => current + 1);
      if (view !== "tasks") navigateToView("tasks");
    },
  });
  useSnapshotQueue(setActionError, {
    hasChat: Boolean(conversation || draftConversation),
    show: () => { navigateToView("workspace"); setSidebarOpen(false); },
    start: () => createConversation(),
  });
  useDiagnosticNavigation(snapshot?.conversations, online, selectConversation, showWorkspace, openSettings, setActionError);

  const paneActions = createPaneActions(runtime, settingsMode, { importProject, createConversation, connectProvider });
  const sceneActions = usePrimarySceneActions({
    pane: paneActions,
    composer: {
      sendMessage: chatNavigation.sendMessage,
      selectGlobalChatProject: chatNavigation.selectGlobalChatProject,
      updateConversation: draft.updateConversation,
      runConversationContextCommand: draft.runConversationContextCommand,
    },
    run,
    snapshot,
    projection: conversationProjection,
    workflows: agentWorkflows,
    workspaceTools,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    selectConversation,
    setView,
    setActionError,
  });
  const workspaceOptions = useConversationWorkspaceOptions({
    connection,
    projection: conversationProjection,
    draftConversation,
    project: composerProject,
    workspaceToolsUnavailable,
  });
  const workspaceScene = useWorkspaceSceneModel({
    view: view === "settings" ? "settings" : "workspace",
    settingsTarget: settingsMode.settingsRoute.target,
    onSettingsNavigate: openSettings,
    settings,
    busyAction,
    project: composerProject,
    draftConversation,
    workspaceToolsUnavailable,
    globalChatActive,
    connection,
    providerMaintenance,
    projection: conversationProjection,
    layout: sceneLayout,
    workspaceTools,
    backendProfileActions,
    desktopTools,
    activityActions,
    appUpdate,
    planSteps,
    workflow: agentWorkflows,
    draftSkills,
    detailLoading: conversationDetailLoading(conversationProjection.detailState, conversation),
    ...conversationMaintenance(providerMaintenance, draftConversation ?? conversation),
    workspaceOptions,
    actions: sceneActions,
    setActionError,
    setLatestContentVisible,
  });
  const { splitScene, shared, openWorkspaceRunPreview } = useSplitPaneScenes({
    split,
    shared: {
      snapshotProjects: projects,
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
      actions: paneActions,
      sendingConversationIds: runtime.sendingConversationIds,
      onTerminal: refreshGit,
      attentionObstructed,
      attentionVisibilityVersion,
    },
    visible: browserWorkspaceVisible,
    conversation,
    project,
    primaryLayout: primaryPaneLayout,
    openConversationInWindow: conversationPlacement.openConversationInWindow,
    openPrimaryWorkspaceRunPreview: activityActions.openWorkspaceRunPreview,
    openInMainView: sceneActions.openConversation,
  });
  const primaryChatDetached = conversationSuppressedInMain && !draftConversation;
  useDockedTerminalOpen(
    detachedChats,
    view === "workspace" && !primaryChatDetached ? conversation?.id ?? null : null,
    sceneLayout.openTerminal,
  );
  const scene = usePrimaryWorkspaceScene({
    scene: workspaceScene,
    snapshot,
    conversation,
    project,
    drafting: Boolean(draftConversation),
    detached: primaryChatDetached,
    detachedWindowOpen,
    delegation: detail?.delegation,
    agentTraces: detail?.agentTraces,
    detailConversationId: detail?.conversation.id,
    sendingConversationIds: runtime.sendingConversationIds,
    splitScene,
    visible: browserWorkspaceVisible,
    layout: sceneLayout,
    shared,
    hostTools: workspaceTools,
    openInMainView: sceneActions.openConversation,
    openWorkspaceRunPreview,
    selectConversation,
    detachedConversationIds: detachedChats.conversationIds,
  });
  const watchers = useWatcherSurfaceController({
    snapshot,
    surface: "main",
    online,
    request,
    primaryConversationId: conversation?.id ?? null,
    visibleConversationIds: split.splitConversationIds,
    detachedConversationIds: detachedChats.conversationIds,
    selectConversation,
    openConversationInSplit: conversationPlacement.openConversationInSplit,
  });
  const libraryAnswers = useLibraryAnswers(connection, run, setActionError);
  const layoutActions = useStableActions({
    ...conversationPlacement,
    setView: navigateToView,
    run: authority.runUserCommand,
    importProject,
    openGlobalChat: profileHasNoProject ? overlays.chooseNewChatProject : chatNavigation.openGlobalChat,
    openNoProjectChat,
    selectProject,
    selectConversation,
    selectMessage: (hit: MessageSearchHit, signal?: AbortSignal) =>
      selectMessage(hit, () => setView("workspace"), signal),
    openLibraryAnswer: (target: MessageSearchTarget) =>
      selectMessage(target, () => setView("workspace"), undefined, LIBRARY_NAVIGATION_COPY),
    openProviderSetup,
    openBackendSetup,
    openProjectSettings: settingsMode.openProjectSettings,
    openSettingsSection: settingsMode.openSettingsSection,
    openSettings,
    closeSettings: settingsMode.closeSettings,
    createConversation,
    openProjectPath: runtime.openProjectPath,
    loadBranches: workspaceTools.loadBranches,
    mutateBranch: workspaceTools.mutateBranch,
    mutateRemote: workspaceTools.mutateRemote,
    refreshGitStatus: () => {
      void workspaceTools.loadGit({ scope: "status" }).catch(() => undefined);
    },
    commit: workspaceTools.commit,
    runProjectAction: activityActions.runProjectAction,
    acknowledgeActivity: activityActions.acknowledgeActivity,
    dismissActivity: activityActions.dismissActivity,
  });
  const openCitationAcrossChats = useCallback<OpenAssistantCitationAcrossChats>((citation, origin, openInPane) => {
    void openAssistantCitation(citation, origin, openInPane, () => setView("workspace"));
  }, [openAssistantCitation]);
  const mainWindowTargetActions = useStableActions({
    selectConversation, createConversation, openSettings, connectProvider, openBackendSetup, reportUnavailable: setActionError,
    openAssistantCitation: (citation: AssistantCitation, origin: string) => openCitationAcrossChats(citation, origin, undefined),
  });
  const placement = useStableController({
    splitConversationIds: split.splitConversationIds,
    splitViewFull: !split.freeOwner,
    detachedConversationIds: detachedChats.conversationIds,
    detachedChatLimitReached: detachedChats.atLimit,
  });

  if (!detachedChats.ready) {
    return (
      <main className="app-startup-loading" aria-busy="true">
        <LoadingMark label="Restoring chat windows" />
      </main>
    );
  }

  return (
    <CursorSdkContext.Provider value={signIn}>
    <UsageLimitsProvider request={request} status={status}>
    <WorkingIndicatorProvider settings={settings.workingIndicator}>
    <TimelineRuntimeProviders status={status} request={request}>
    <DuoJudgeNoticeContext.Provider value={judgeNotices}>
    <LibraryAnswerContext.Provider value={libraryAnswers}>
    <AssistantCitationAppNavigationContext.Provider value={openCitationAcrossChats}>
    <Suspense fallback={null}><DialogPresence open={overlays.addProjectOpen}><AddProjectDialog onClose={() => overlays.setAddProjectOpen(false)} onImport={chatNavigation.importProject} /></DialogPresence></Suspense>
    <WatcherContext.Provider value={watchers.surface}>
    <WatcherAttachHost target={watchers.attach.target} snapshot={snapshot} settings={settings} request={request}
      onClose={watchers.attach.close} onAttached={watchers.attach.attached}
      onOpenProviderSetup={openProviderSetup} onOpenBackendSetup={openBackendSetup} />
    <SidebarGroupActionsProvider snapshot={snapshot} run={run} createConversation={createConversation}
      online={online} detached={detachedChats.conversationIds}
      openDraft={async (target) => {
        if (detachedChats.conversationIds.has(target.id)) return false;
        if (await selectConversationInMain(target, { preserveDraft: true, focusComposer: false }) === false) return false;
        showWorkspace();
        return true;
      }}>
    <SidebarProfilesContext.Provider value={profiles}>
    <RuntimeConnectionProvider connection={connection}>
    <AppLayout
      platform={platform} documentActive={documentPresence > 1} documentVisible={documentPresence > 0}
      settings={settings} connection={connection} appUpdate={appUpdate} updateEverything={updateEverything}
      providerQuotaNotices={providerQuotaNotices} workspaceLayout={workspaceLayout}
      view={view} busyAction={busyAction} overlays={overlays}
      visibleError={actionError ?? connectionToastError(connection)} setActionError={setActionError}
      project={composerProject}
      conversation={conversation}
      headerConversation={draftConversation ?? conversation}
      placement={placement}
      mainWindowTargetActions={mainWindowTargetActions}
      conversationSuppressedInMain={conversationSuppressedInMain}
      scenePanel={sceneLayout}
      workspaceToolsUnavailableReason={primaryChatDetached ? DETACHED_CHAT_TOOLS_REASON : workspaceToolsUnavailableReason}
      repository={workspaceTools}
      multiSpawn={multiSpawn}
      scene={scene}
      request={request}
      providerAuth={signIn}
      actions={layoutActions}
    />
    </RuntimeConnectionProvider>
    </SidebarProfilesContext.Provider>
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
