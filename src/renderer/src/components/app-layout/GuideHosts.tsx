import type { AppShortcutLabels } from "../../utils/appShortcutLabel";
import { HelpGuideHost } from "../HelpGuideHost";
import { useUsagePopupOpener } from "../usage-limits-state";
import { WelcomeGuideHost } from "../WelcomeGuideHost";
import { WhatsNewHost } from "../WhatsNewHost";
import type { AppLayoutActions, AppUpdate, Connection } from "./types";

export function GuideHosts({
  shortcutLabel,
  connection,
  appUpdate,
  signInOpen,
  currentProjectId,
  onSearch,
  onDailyWork,
  onTasks,
  onLibrary,
  onLeave,
  onError,
  actions,
}: {
  shortcutLabel: AppShortcutLabels;
  connection: Connection;
  appUpdate: AppUpdate;
  signInOpen: boolean;
  currentProjectId: string | null;
  onSearch: () => void;
  onDailyWork: () => void;
  onTasks: () => void;
  onLibrary: () => void;
  onLeave: () => void;
  onError: (message: string) => void;
  actions: Pick<AppLayoutActions, "importProject" | "openProviderSetup" | "openSettings">;
}): React.JSX.Element {
  const openUsage = useUsagePopupOpener();
  const importProject = (): void => void actions.importProject();
  return (
    <>
      <WelcomeGuideHost
        snapshot={connection.snapshot}
        blocked={signInOpen}
        existingProfile={Boolean(connection.databaseRecoveryNotice)}
        shortcuts={[
          { keys: shortcutLabel("search"), label: "Search" },
          { keys: shortcutLabel("new-chat"), label: "New chat" },
          { keys: shortcutLabel("toggle-sidebar"), label: "Sidebar" },
          { keys: shortcutLabel("toggle-terminal"), label: "Terminal" },
        ]}
        onOpenProviderSetup={actions.openProviderSetup}
        onAddProject={importProject}
      />
      <HelpGuideHost
        shortcutLabel={shortcutLabel}
        commands={{
          "add-project": importProject,
          search: onSearch,
          usage: () => openUsage?.(),
          "daily-work": onDailyWork,
          tasks: onTasks,
          library: onLibrary,
        }}
        projects={connection.snapshot?.projects ?? []}
        currentProjectId={currentProjectId}
        onOpenSettings={actions.openSettings}
        onLeave={onLeave}
        onLoadError={onError}
      />
      <WhatsNewHost workspaceReady={connection.status === "online" && connection.snapshot !== null} snapshot={connection.snapshot}
        appUpdateStatus={appUpdate.status} onOpenSettings={actions.openSettings} onLoadError={onError} />
    </>
  );
}
