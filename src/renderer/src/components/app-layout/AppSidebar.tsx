import { Suspense } from "react";
import type { Project } from "@shared/contracts";

import type { AppView } from "../../appView";
import type { ConversationCommands } from "../../hooks/useConversationCommands";
import { useProjectCommands } from "../../hooks/useProjectCommands";
import type { useSidebarCollapseMotion } from "../../hooks/useSidebarCollapseMotion";
import { useStableActions } from "../../hooks/useStableController";
import type { UpdateEverythingController } from "../../hooks/useUpdateEverything";
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MIN_WIDTH } from "../../hooks/useWorkspaceLayout";
import type { AppShortcutLabels } from "../../utils/appShortcutLabel";
import { useSidebarReveal } from "../../utils/sidebarRequests";
import { PaneResizeHandle } from "../PaneResizeHandle";
import type { AppLayoutActions, AppUpdate, Connection, PanePlacement, WorkspaceLayout } from "./types";
import { lazySurface } from "../lazySurface";
import { failedSidebar } from "../sidebar/failedSidebar";

const Sidebar = lazySurface(async () => ({
  default: (await import("../Sidebar")).Sidebar,
}), failedSidebar);

export function AppSidebar({
  shortcutLabel,
  confirmDestructiveActions,
  connection,
  appUpdate,
  updateEverything,
  layout,
  motion,
  view,
  busy,
  placement,
  dailyWorkOpen,
  conversationCommands,
  onOpenDailyWork,
  onChooseNewChatProject,
  onOpenMultiSpawn,
  actions,
}: {
  shortcutLabel: AppShortcutLabels;
  confirmDestructiveActions: boolean;
  connection: Connection;
  appUpdate: AppUpdate;
  updateEverything: UpdateEverythingController | undefined;
  layout: WorkspaceLayout;
  motion: ReturnType<typeof useSidebarCollapseMotion>;
  view: AppView;
  busy: boolean;
  placement: PanePlacement;
  dailyWorkOpen: boolean;
  conversationCommands: ConversationCommands;
  onOpenDailyWork: () => void;
  onChooseNewChatProject: () => void;
  onOpenMultiSpawn: () => void;
  actions: AppLayoutActions;
}): React.JSX.Element {
  const {
    sidebarOpen,
    setSidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileNavigation,
    appShellRef,
    sidebar,
  } = layout;
  const collapsing = motion === "collapsing";
  const concealedOnMobile = mobileNavigation && !sidebarOpen ? true : undefined;
  useSidebarReveal(mobileNavigation, setSidebarOpen, setSidebarCollapsed);
  const projectCommands = useProjectCommands({
    run: actions.run,
    confirmDestructiveActions,
  });
  const navigation = useStableActions({
    onClose: () => setSidebarOpen(false),
    onViewChange: (next: AppView) => {
      if (next === "settings") actions.openSettings();
      else actions.setView(next);
    },
    onOpenHome: actions.openGlobalChat,
    onImportProject: () => void actions.importProject(),
    onSelectConversation: actions.selectConversation,
    onOpenConversationInSplit: actions.openConversationInSplit,
    onOpenConversationInWindow: actions.openConversationInWindow,
    onCloseConversationSplit: actions.closeConversationSplit,
    onCreateConversation: actions.createConversation,
    onChooseNewChatProject,
    onOpenMultiSpawn,
    onOpenDailyWork,
    onOpenAgentSettings: () => actions.openSettingsSection("agents"),
    onOpenProjectSettings: (project: Project) => actions.openProjectSettings(project.id),
    onAcknowledgeRun: actions.acknowledgeActivity,
    onDismissRun: actions.dismissActivity,
    onOpenProject: (project: Project) => actions.openProjectPath({
      projectId: project.id,
      relativePath: ".",
      action: "open-externally",
    }),
  });

  return (
    <>
      {(mobileNavigation || !sidebarCollapsed || collapsing) && (
        <Suspense
          fallback={(
            <aside
              className={`sidebar${sidebarOpen ? " is-open" : ""}`}
              aria-label="Project navigation"
              aria-busy="true"
              aria-hidden={concealedOnMobile}
              inert={concealedOnMobile}
            />
          )}
        >
          <Sidebar
            {...navigation}
            {...conversationCommands.menu}
            {...conversationCommands.row}
            {...projectCommands}
            {...placement}
            snapshot={connection.snapshot}
            connectionStatus={connection.status}
            view={view}
            open={sidebarOpen}
            concealed={collapsing}
            busy={busy}
            appUpdate={appUpdate}
            updateEverything={updateEverything}
            layoutWidth={collapsing ? sidebar.openValue : sidebar.value}
            newChatShortcut={shortcutLabel("new-chat")}
            tasksShortcut={shortcutLabel("tasks")}
            settingsShortcut={shortcutLabel("settings")}
            dailyWorkOpen={dailyWorkOpen}
          />
        </Suspense>
      )}

      {!mobileNavigation && !sidebarCollapsed && (
        <PaneResizeHandle
          label="Resize project navigation"
          controls="main-workspace"
          containerRef={appShellRef}
          orientation="vertical"
          value={sidebar.value}
          min={SIDEBAR_MIN_WIDTH}
          max={sidebar.max}
          defaultValue={SIDEBAR_DEFAULT_WIDTH}
          onChange={sidebar.onChange}
          onCommit={sidebar.onCommit}
          valueText={(value) => `${value} pixels for project navigation`}
          className="sidebar-resize-handle"
        />
      )}
    </>
  );
}
