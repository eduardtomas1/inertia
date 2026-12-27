import { Suspense, type ReactNode } from "react";
import clsx from "clsx";
import { ArrowLeft, Bookmark, Clock, ListTodo, RefreshCw, Settings } from "lucide-react";
import type { AppSnapshot } from "@shared/contracts";
import type { AppView } from "../../appView";
import type { AppUpdateController } from "../../hooks/useAppUpdate";
import type { UpdateEverythingController } from "../../hooks/useUpdateEverything";
import { DailyWorkMark } from "../DailyWorkMark";
import {
  loadDailyWorkDialog,
  loadLibraryView,
  loadScheduledTasksView,
  loadSettingsView,
  loadTasksView,
} from "../lazySurfaceLoaders";
import { IconButton } from "../ui";
import { SidebarHelpButton } from "./SidebarHelpButton";
import { sidebarTasksLabel } from "./sidebarTaskCount";
import { SidebarUsageButton } from "./SidebarUsageButton";
import { lazySurface } from "../lazySurface";
import { failedControl } from "../surfaceFailure";

const SidebarUpdateControl = lazySurface(async () => ({
  default: (await import("./SidebarUpdateControl")).SidebarUpdateControl,
}), failedControl("Application updates"));

type FooterDestination = Extract<AppView, "settings" | "tasks" | "schedules" | "library">;

function DestinationButton({ destination, view, label, shortcut, preload, onNavigate, children }: {
  destination: FooterDestination;
  view: AppView;
  label: string;
  shortcut?: string;
  preload: () => unknown;
  onNavigate: (view: AppView) => void;
  children: ReactNode;
}): React.JSX.Element {
  const active = view === destination;
  return (
    <IconButton
      label={label}
      shortcut={shortcut}
      className={clsx("sidebar-destination", `sidebar-destination-${destination}`, active && "is-active")}
      aria-current={active ? "page" : undefined}
      onFocus={() => void preload()}
      onPointerDown={() => void preload()}
      onPointerEnter={() => void preload()}
      onClick={() => onNavigate(destination)}
    >
      {children}
    </IconButton>
  );
}

export function SidebarFooter({
  view,
  tasksNeedYou,
  tasksShortcut,
  settingsShortcut,
  dailyWorkOpen,
  appUpdate,
  updateEverything,
  snapshot,
  profileRow,
  undoNotice,
  onNavigate,
  onOpenDailyWork,
  onClose,
  onOpenAgentSettings,
}: {
  view: AppView;
  tasksNeedYou: number;
  tasksShortcut?: string;
  settingsShortcut?: string;
  dailyWorkOpen: boolean;
  appUpdate?: AppUpdateController;
  updateEverything?: UpdateEverythingController;
  snapshot: AppSnapshot | null;
  profileRow: ReactNode;
  undoNotice: ReactNode;
  onNavigate: (view: AppView) => void;
  onOpenDailyWork: () => void;
  onClose: () => void;
  onOpenAgentSettings?: () => void;
}): React.JSX.Element {
  return (
    <div className="sidebar-footer sidebar-utility-footer">
      {profileRow}
      {view !== "workspace" && view !== "home" && (
        <IconButton label="Back to workspace" aria-label="Workspace" className="sidebar-destination" onClick={() => onNavigate("workspace")}>
          <ArrowLeft size={16} />
        </IconButton>
      )}
      <DestinationButton destination="settings" view={view} label="Settings" shortcut={settingsShortcut} preload={loadSettingsView} onNavigate={onNavigate}>
        <Settings size={16} />
      </DestinationButton>
      <DestinationButton destination="tasks" view={view} label={sidebarTasksLabel(tasksNeedYou)} shortcut={tasksShortcut} preload={loadTasksView} onNavigate={onNavigate}>
        <ListTodo size={16} />
        {tasksNeedYou > 0 && <span className="sidebar-tasks-dot" aria-hidden="true" />}
      </DestinationButton>
      <DestinationButton destination="schedules" view={view} label="Schedules" preload={loadScheduledTasksView} onNavigate={onNavigate}>
        <Clock size={16} />
      </DestinationButton>
      <DestinationButton destination="library" view={view} label="Library" preload={loadLibraryView} onNavigate={onNavigate}>
        <Bookmark size={16} />
      </DestinationButton>
      <IconButton
        label="Daily work"
        className={clsx("sidebar-destination", dailyWorkOpen && "is-open")}
        aria-haspopup="dialog"
        aria-expanded={dailyWorkOpen}
        onFocus={() => void loadDailyWorkDialog()}
        onPointerDown={() => void loadDailyWorkDialog()}
        onPointerEnter={() => void loadDailyWorkDialog()}
        onClick={() => { onOpenDailyWork(); onClose(); }}
      >
        <DailyWorkMark size={16} />
      </IconButton>
      <SidebarUsageButton onOpen={onClose} />
      <SidebarHelpButton />
      {undoNotice}
      {appUpdate && (
        <Suspense fallback={<IconButton label="Loading application updates" className="sidebar-update-button" disabled><RefreshCw size={16} /></IconButton>}>
          <SidebarUpdateControl controller={appUpdate} everything={updateEverything} snapshot={snapshot} onOpenAgentSettings={onOpenAgentSettings} />
        </Suspense>
      )}
    </div>
  );
}
