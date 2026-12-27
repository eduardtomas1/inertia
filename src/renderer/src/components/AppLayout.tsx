import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties, type Dispatch, type SetStateAction } from "react";
import type { AppSettings, Conversation, Project, ServerEvent } from "@shared/contracts";
import { MAC_BRAND_SAFE_INSET } from "@shared/window-chrome";

import type { AppView } from "../appView";
import { EditorPreferenceContext, useAvailableEditors } from "../hooks/useAvailableEditors";
import type { AppOverlays } from "../hooks/useAppOverlays";
import { useConversationCommands } from "../hooks/useConversationCommands";
import { useLaunchIntro } from "../hooks/useLaunchIntro";
import type { MainWindowTargetAppActions } from "../hooks/useMainWindowTargets";
import type { MultiSpawnController } from "../hooks/useMultiSpawn";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import type { ProviderQuotaNoticeController } from "../hooks/useProviderQuotaNotices";
import { useSidebarCollapseMotion } from "../hooks/useSidebarCollapseMotion";
import { useTaskNavigation } from "../hooks/useTaskNavigation";
import type { UpdateEverythingController } from "../hooks/useUpdateEverything";
import type { WorkspacePanelActions } from "../hooks/useWorkspaceLayout";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { appShortcutLabels } from "../utils/appShortcutLabel";
import { activeConversationIsVisible } from "../utils/activeConversationVisibility";
import { requestHeaderBranchMenu } from "../utils/checkoutBranchMenu";
import { activateNotificationConversation } from "../utils/notificationActivation";
import { openLineageAware } from "../utils/openLineageAware";
import { paletteWorkspaceCommands } from "../utils/paletteWorkspaceCommands";
import { panelFillsWorkspace } from "../utils/rightPanelSurfaces";
import { AppHeader } from "./app-layout/AppHeader";
import { BackgroundHosts } from "./app-layout/BackgroundHosts";
import { DailyWorkHost } from "./app-layout/DailyWorkHost";
import { GitDialogs } from "./app-layout/GitDialogs";
import { GuideHosts } from "./app-layout/GuideHosts";
import { MultiSpawnHost } from "./app-layout/MultiSpawnHost";
import type { AppLayoutActions, AppUpdate, Connection, PanePlacement, RepositoryState, WorkspaceLayout } from "./app-layout/types";
import { useGitDialogs } from "./app-layout/useGitDialogs";
import { WorkspaceView } from "./app-layout/WorkspaceView";
import { AppSidebar } from "./app-layout/AppSidebar";
import { AppNavigationOverlays } from "./AppNavigationOverlays";
import { AppStatusOverlays, StatusToastStack } from "./AppStatusOverlays";
import { scheduleFrequentSurfacePrefetch } from "./lazySurfaceLoaders";
import { RuntimeConnectionFallback } from "./RuntimeConnectionStatus";
import { useSidebarProfiles } from "./sidebar/SidebarProfiles";
import { SplitDropLayer } from "./SplitDropLayer";
import { TaskCreatedNotice } from "./tasks/TaskCreatedNotice";
import { useTaskCreationController } from "./tasks/taskCreation";
import { useUsagePopupOpen } from "./usage-limits-state";
import { PanelLayoutControls } from "./workspace-header/PanelLayoutControls";
import type { WorkspaceSceneProps } from "./WorkspaceScene";

interface AppLayoutProps {
  platform: string;
  documentActive: boolean;
  documentVisible: boolean;
  settings: AppSettings;
  connection: Connection;
  appUpdate: AppUpdate;
  updateEverything?: UpdateEverythingController;
  providerQuotaNotices: ProviderQuotaNoticeController;
  workspaceLayout: WorkspaceLayout;
  view: AppView;
  busyAction: string | null;
  visibleError: string | null;
  setActionError: Dispatch<SetStateAction<string | null>>;
  overlays: AppOverlays;
  project: Project | null;
  conversation: Conversation | null;
  headerConversation: Conversation | null;
  placement: PanePlacement;
  mainWindowTargetActions: MainWindowTargetAppActions;
  conversationSuppressedInMain: boolean;
  scenePanel: WorkspacePanelActions;
  workspaceToolsUnavailableReason: string | null;
  repository: RepositoryState;
  multiSpawn: MultiSpawnController;
  scene: WorkspaceSceneProps;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  providerAuth: Parameters<typeof AppStatusOverlays>[0]["providerAuth"];
  actions: AppLayoutActions;
}

export const AppLayout = memo(function AppLayout({
  platform,
  documentActive,
  documentVisible,
  settings,
  connection,
  appUpdate,
  updateEverything,
  providerQuotaNotices,
  workspaceLayout,
  view,
  busyAction,
  visibleError,
  setActionError,
  overlays,
  project,
  conversation,
  headerConversation,
  placement,
  mainWindowTargetActions,
  conversationSuppressedInMain,
  scenePanel,
  workspaceToolsUnavailableReason,
  repository,
  multiSpawn,
  scene,
  request,
  providerAuth,
  actions,
}: AppLayoutProps): React.JSX.Element {
  const { snapshot } = connection;
  const { setView } = actions;
  const { gitStatus } = repository;
  const { commitDialogOpen, setCommitDialogOpen, dailyWorkOpen, setDailyWorkOpen, paletteOpen, setPaletteOpen, paletteView, chooseNewChatProject, helpOpen } = overlays;
  const shortcutLabel = appShortcutLabels(platform, settings.keybindings);
  const taskNavigation = useTaskNavigation({ view, setView, setFocusAddRequest: overlays.setTasksFocusAddRequest });
  const taskCreation = useTaskCreationController({
    snapshot,
    request: (command, options) => actions.run(command.type, command, options),
    onError: setActionError,
  });
  const conversationCommands = useConversationCommands({
    run: actions.run,
    snapshot,
    confirmDestructiveActions: settings.confirmDestructiveActions,
  });
  const gitDialogs = useGitDialogs({ project, conversation, gitStatus, reportError: setActionError });
  const { workScope } = useSidebarProfiles();
  const [cornerControlsWidth, setCornerControlsWidth] = useState(0);
  const {
    sidebarOpen,
    setSidebarOpen,
    sidebarCollapsed,
    mobileNavigation,
    toolsVisible,
    panelPresentation,
    appShellRef,
    workspaceBodyRef,
    appShellStyle,
    workspaceBodyStyle,
  } = workspaceLayout;
  const shellStyle = platform === "darwin"
    ? {
        ...appShellStyle,
        "--mac-titlebar-brand-safe-inset": `${MAC_BRAND_SAFE_INSET}px`,
      } as CSSProperties
    : appShellStyle;
  useNativePreviewSuspension(
    Boolean(visibleError)
      || providerQuotaNotices.notices.length > 0
      || taskCreation.notice !== null
      || commitDialogOpen
      || dailyWorkOpen
      || gitDialogs.pullRequestOpen
      || multiSpawn.open,
  );
  const showWorkspace = (): void => setView("workspace");
  const openLibrary = useCallback(() => setView("library"), [setView]);
  const closeSidebar = (): void => setSidebarOpen(false);
  const activateThread = (thread: Conversation, asMainChat: boolean): void => {
    setDailyWorkOpen(false);
    activateNotificationConversation(thread, {
      selectConversation: (item) => asMainChat
        ? actions.selectConversation(item)
        : openLineageAware(item, snapshot, actions.selectConversation),
      showWorkspace,
      closeSidebar,
      closePalette: () => setPaletteOpen(false),
      closeCommitDialog: () => setCommitDialogOpen(false),
      closePullRequestDialog: gitDialogs.closePullRequest,
      closeProviderAuth: providerAuth.onClose,
    });
  };
  useEffect(() => {
    if (connection.status !== "online") return;
    return scheduleFrequentSurfacePrefetch();
  }, [connection.status]);
  const usageOpen = useUsagePopupOpen();
  const activeConversationVisible = !conversationSuppressedInMain
    && activeConversationIsVisible({
      view,
      commitDialogOpen,
      dailyWorkOpen,
      pullRequestDialogOpen: gitDialogs.pullRequestOpen,
      multiSpawnOpen: multiSpawn.open,
      paletteOpen,
      providerAuthOpen: Boolean(providerAuth.provider),
      mobileSidebarOpen: mobileNavigation && sidebarOpen,
      helpOpen,
      usageOpen,
    });

  const { tools } = scene;
  const isServerConversation = Boolean(
    headerConversation && conversation && headerConversation.id === conversation.id,
  );
  const cornerControlsVisible = view === "workspace" && project !== null;
  const mainPanelOpen = view === "workspace"
    && placement.splitConversationIds.size === 0
    && toolsVisible
    && tools !== null;
  const frameHasInlinePanel = mainPanelOpen && panelPresentation === "inline";
  const frameHasSheetPanel = mainPanelOpen && panelPresentation === "sheet";
  const frameHasMaximizedPanel = frameHasInlinePanel && panelFillsWorkspace(tools?.panel);
  const frameHasSplitView = view === "workspace" && Boolean(scene.splitScene);
  const frameStyle = {
    ...workspaceBodyStyle,
    "--workspace-corner-controls-width": `${cornerControlsVisible ? cornerControlsWidth : 0}px`,
  } as CSSProperties;
  const { editors: detectedEditors } = useAvailableEditors();
  const editorPreference = useMemo(() => ({
    preferredEditor: settings.preferredEditor,
    detectedEditors,
  }), [detectedEditors, settings.preferredEditor]);
  const terminalShortcut = shortcutLabel("toggle-terminal");
  const mutateRemote = (type: Parameters<AppLayoutActions["mutateRemote"]>[0]) => (): void => {
    void actions.mutateRemote(type).catch(() => undefined);
  };

  const workspaceCommands = paletteOpen && view === "workspace" && project && headerConversation
    ? paletteWorkspaceCommands({
        surfaces: tools ? {
          unavailable: tools.panel.unavailable ?? {},
          open: tools.panel.onOpenSurface,
        } : null,
        git: {
          status: gitStatus,
          busy: Boolean(busyAction),
          commit: () => setCommitDialogOpen(true),
          fetch: mutateRemote("git.fetch"),
          pull: mutateRemote("git.pull"),
          push: mutateRemote("git.push"),
          createPullRequest: gitDialogs.openPullRequest,
          switchBranch: () => { requestHeaderBranchMenu(); },
        },
        terminal: tools ? {
          unavailableReason: workspaceToolsUnavailableReason,
          shortcut: terminalShortcut,
          toggle: scenePanel.toggleTerminal,
        } : null,
        window: isServerConversation && conversation ? {
          conversation,
          isDetached: placement.detachedConversationIds.has(conversation.id),
          detachedChatLimitReached: placement.detachedChatLimitReached,
          openInWindow: actions.openConversationInWindow,
        } : null,
      })
    : undefined;

  const [appBooted, setAppBooted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAppBooted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const launchIntro = useLaunchIntro(Boolean(snapshot));
  const sidebarMotion = useSidebarCollapseMotion(sidebarCollapsed, mobileNavigation, appShellRef);

  return (
    <EditorPreferenceContext.Provider value={editorPreference}>
    <div
      ref={appShellRef}
      className={`app-shell platform-${platform}${
        sidebarCollapsed && !mobileNavigation ? " is-sidebar-collapsed" : ""
      }`}
      data-app-boot={appBooted ? "ready" : "initial"}
      data-app-intro={launchIntro ? "" : undefined}
      data-sidebar-collapse={sidebarMotion ?? undefined}
      data-interface-scale={settings.interfaceScale}
      data-runtime-generation={connection.runtimeGeneration ?? undefined}
      data-connection-status={connection.status}
      data-document-visible={documentVisible}
      style={shellStyle}
    >
      <BackgroundHosts
        snapshot={snapshot}
        settings={settings}
        documentActive={documentActive}
        activeConversationVisible={activeConversationVisible}
        placement={placement}
        mainWindowTargetActions={mainWindowTargetActions}
        onActivate={activateThread}
      />
      <AppSidebar
        shortcutLabel={shortcutLabel}
        confirmDestructiveActions={settings.confirmDestructiveActions}
        connection={connection}
        appUpdate={appUpdate}
        updateEverything={updateEverything}
        layout={workspaceLayout}
        motion={sidebarMotion}
        view={view}
        busy={busyAction === "project.create"}
        placement={placement}
        dailyWorkOpen={dailyWorkOpen}
        conversationCommands={conversationCommands}
        onOpenDailyWork={() => setDailyWorkOpen(true)}
        onChooseNewChatProject={chooseNewChatProject}
        onOpenMultiSpawn={multiSpawn.openDialog}
        actions={actions}
      />

      <section
        className="workspace-shell"
        id="main-workspace"
        tabIndex={-1}
        inert={mobileNavigation && sidebarOpen ? true : undefined}
      >
        <div
          className={`workspace-frame${frameHasInlinePanel ? " has-right-panel" : ""}${frameHasSheetPanel ? " has-right-sheet" : ""}${frameHasMaximizedPanel ? " has-maximized-panel" : ""}${frameHasSplitView ? " has-split-view" : ""}${cornerControlsVisible ? " has-corner-controls" : ""}`}
          style={frameStyle}
        >
          <AppHeader
            shortcutLabel={shortcutLabel}
            settings={settings}
            connection={connection}
            view={view}
            layout={workspaceLayout}
            project={project}
            conversation={conversation}
            headerConversation={headerConversation}
            isServerConversation={isServerConversation}
            scene={scene}
            scenePanel={scenePanel}
            repository={repository}
            gitDialogs={gitDialogs}
            busy={Boolean(busyAction)}
            filesAvailable={!workspaceToolsUnavailableReason}
            detectedEditors={detectedEditors}
            placement={placement}
            conversationCommands={conversationCommands}
            onOpenTask={taskNavigation.openTask}
            onCommit={() => setCommitDialogOpen(true)}
            actions={actions}
          />
          {cornerControlsVisible && (
            <PanelLayoutControls
              usage={tools?.usage.usage ?? null}
              terminalAvailable={Boolean(tools) && !workspaceToolsUnavailableReason}
              {...(workspaceToolsUnavailableReason
                ? { terminalUnavailableLabel: workspaceToolsUnavailableReason }
                : {})}
              terminalOpen={scenePanel.terminalOpen}
              terminalShortcutLabel={terminalShortcut}
              rightPanelAvailable={Boolean(tools)}
              rightPanelOpen={Boolean(tools) && scenePanel.panel.isOpen}
              rightPanelUnavailableLabel={workspaceToolsUnavailableReason ?? "Right panel is unavailable"}
              activeBackgroundTaskCount={tools?.panel.activeBackgroundTaskCount ?? 0}
              onToggleTerminal={scenePanel.toggleTerminal}
              onToggleRightPanel={scenePanel.toggleWorkspaceTools}
              onOpenUsage={() => scenePanel.openSurface("usage")}
              onWidthChange={setCornerControlsWidth}
            />
          )}

          <div
            ref={workspaceBodyRef}
            id="workspace-content"
            data-view={view}
            className={`workspace-body${
              frameHasInlinePanel ? " has-tools" : ""
            }${frameHasSheetPanel ? " has-tools-sheet" : ""}${frameHasMaximizedPanel ? " has-maximized-panel" : ""}`}
          >
            <WorkspaceView
              view={view}
              connection={connection}
              settings={settings}
              scene={scene}
              taskCreator={taskCreation.creator}
              taskNavigation={taskNavigation}
              focusAddTaskRequest={overlays.tasksFocusAddRequest}
              onError={setActionError}
              actions={actions}
            />
          </div>
          {view === "workspace" && (
            <SplitDropLayer
              surfaceRef={workspaceBodyRef}
              planDrop={conversation ? actions.planConversationDrop : null}
              onDrop={actions.dropConversationInSplit}
            />
          )}
          <RuntimeConnectionFallback />
          <StatusToastStack
            confirmation={taskCreation.notice && (
              <TaskCreatedNotice
                key={taskCreation.notice.id}
                notice={taskCreation.notice}
                onOpenTasks={taskNavigation.openTasks}
                onDismiss={taskCreation.dismissNotice}
              />
            )}
            appUpdate={appUpdate}
            providerQuotaNotices={providerQuotaNotices}
            error={visibleError}
            onDismissError={() => {
              setActionError(null);
              connection.clearError();
            }}
            databaseRecoveryNotice={connection.databaseRecoveryNotice}
            onDismissDatabaseRecoveryNotice={connection.dismissDatabaseRecoveryNotice}
            onImportRecovery={async () => {
              const result = await window.inertia.importRecoveryData();
              if (result.status === "imported") {
                connection.dismissDatabaseRecoveryNotice();
              }
            }}
            onCopyRecoveryReport={async () => {
              const result = await window.inertia.copyRuntimeDiagnosticReport(
                snapshot?.lifecycleDiagnostics ?? null,
              );
              if (!result.copied) throw new Error("The recovery report could not be copied.");
            }}
          />
        </div>
      </section>

      <GitDialogs
        dialogs={gitDialogs}
        project={project}
        conversation={conversation}
        repository={repository}
        reviewSummary={tools?.changes.summary ?? null}
        busyAction={busyAction}
        commitOpen={commitDialogOpen}
        onCloseCommit={() => setCommitDialogOpen(false)}
        onError={setActionError}
        actions={actions}
      />
      <DailyWorkHost
        open={dailyWorkOpen}
        connection={connection}
        request={request}
        selectConversation={actions.selectConversation}
        onClose={() => setDailyWorkOpen(false)}
        onOpened={() => {
          showWorkspace();
          closeSidebar();
        }}
      />
      <MultiSpawnHost multiSpawn={multiSpawn} connection={connection} settings={settings} actions={actions} />
      <AppNavigationOverlays
        snapshot={snapshot}
        paletteOpen={paletteOpen}
        paletteView={paletteView}
        currentProjectId={workScope.currentProjectId}
        newThreadShortcut={shortcutLabel("new-chat")}
        setPaletteOpen={setPaletteOpen}
        setWorkspaceView={showWorkspace}
        selectProject={actions.selectProject}
        selectConversation={actions.selectConversation}
        selectMessage={actions.selectMessage}
        sendCommand={connection.sendCommand}
        createConversation={() => actions.createConversation()}
        createConversationIn={(project) => actions.createConversation(project)}
        openNoProjectChat={actions.openNoProjectChat}
        importProject={actions.importProject}
        openSettings={actions.openSettings}
        openTasks={taskNavigation.openTasks}
        openLibrary={openLibrary}
        addTask={taskNavigation.addTask}
        {...(workspaceCommands ? { workspaceCommands, groupChat: isServerConversation ? conversation : null } : {})}
      />
      <AppStatusOverlays
        providerAuth={providerAuth}
        appUpdate={appUpdate}
        providerQuotaNotices={providerQuotaNotices}
        error={visibleError}
        databaseRecoveryNotice={connection.databaseRecoveryNotice}
      />
      <GuideHosts
        shortcutLabel={shortcutLabel}
        connection={connection}
        appUpdate={appUpdate}
        signInOpen={Boolean(providerAuth.provider)}
        currentProjectId={workScope.currentProjectId}
        onSearch={() => setPaletteOpen(true)}
        onDailyWork={() => setDailyWorkOpen(true)}
        onTasks={taskNavigation.openTasks}
        onLibrary={openLibrary}
        onLeave={closeSidebar}
        onError={setActionError}
        actions={actions}
      />
    </div>
    </EditorPreferenceContext.Provider>
  );
});
