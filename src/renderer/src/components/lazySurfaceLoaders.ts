import type { WorkspacePanelTab } from "./workspacePanelTypes";
import { createSurfaceLoader } from "../utils/surfaceLoader";
import { loadModelSourceRail } from "./chatSurfaceLoaders";
import { loadUsageLimitsPanel, loadUsagePopup } from "./usageLimitsLoaders";

export const loadCommandPalette = createSurfaceLoader(async () => ({
  default: (await import("./CommandPalette")).CommandPalette,
}));
export const loadCommitDialog = createSurfaceLoader(() => import("./CommitDialog"));
export const loadConversationSplitView = createSurfaceLoader(() => import("./ConversationSplitView"));
export const loadDailyWorkDialog = createSurfaceLoader(async () => ({
  default: (await import("./DailyWorkDialog")).DailyWorkDialog,
}));
export const loadAttachmentsSurface = createSurfaceLoader(() => import("./AttachmentsSurface"));
export const loadBackgroundTasksSurface = createSurfaceLoader(() => import("./BackgroundTasksSurface"));
export const loadFilesPanel = createSurfaceLoader(() => import("./FilesPanel"));
export const loadGoalPanel = createSurfaceLoader(() => import("./GoalPanel"));
export const loadHistoricalDiffPanel = createSurfaceLoader(() => import("./HistoricalDiffPanel"));
export const loadMultiSpawnDialog = createSurfaceLoader(() => import("./MultiSpawnDialog"));
export const loadPlanPanel = createSurfaceLoader(() => import("./PlanPanel"));
export const loadPreMergeConfidenceLauncher = createSurfaceLoader(
  () => import("./PreMergeConfidenceLauncher"),
);
export const loadPreviewPanel = createSurfaceLoader(() => import("./PreviewPanel"));
export const loadProviderAuthDialog = createSurfaceLoader(() => import("./ProviderAuthDialog"));
export const loadSettingsView = createSurfaceLoader(async () => ({
  default: (await import("./SettingsView")).SettingsView,
}));
export const loadUsageSurface = createSurfaceLoader(() => import("./UsageSurface"));
export const loadTasksView = createSurfaceLoader(async () => ({
  default: (await import("./TasksView")).TasksView,
}));
export const loadScheduledTasksView = createSurfaceLoader(async () => ({
  default: (await import("./ScheduledTasksView")).ScheduledTasksView,
}));
export const loadLibraryView = createSurfaceLoader(async () => ({
  default: (await import("./LibraryView")).LibraryView,
}));
export const loadWorkspaceGitActionMenu = createSurfaceLoader(() => import("./WorkspaceGitActionMenu"));
export const loadWorkspaceTerminal = createSurfaceLoader(async () => ({
  default: (await import("./WorkspaceTerminal")).WorkspaceTerminal,
}));
export const loadTerminalPanel = createSurfaceLoader(() => import("./TerminalPanel"));
export const loadWorkspaceChangesPanel = createSurfaceLoader(() => import("./WorkspaceChangesPanel"));
export { loadWelcomeGuide } from "./welcomeGuideLoader";

const frequentSurfaceLoads = [
  loadCommandPalette,
  loadConversationSplitView,
  loadDailyWorkDialog,
  loadSettingsView,
  loadUsagePopup,
  loadUsageLimitsPanel,
  loadTasksView,
  loadModelSourceRail,
] as const;

export const SURFACES_PREFETCHED_ATTRIBUTE = "surfacesPrefetched";

export async function prefetchFrequentSurfaces(): Promise<void> {
  await Promise.allSettled(frequentSurfaceLoads.map((load) => load()));
}

export function prefetchWorkspaceTool(tab: WorkspacePanelTab): void {
  if (tab === "terminal") {
    void loadWorkspaceTerminal();
    void loadTerminalPanel();
  } else if (tab === "attachments") {
    void loadAttachmentsSurface();
  } else if (tab === "usage") {
    void loadUsageSurface();
  } else if (tab === "agents") {
    void loadBackgroundTasksSurface();
  } else if (tab === "changes") {
    void loadWorkspaceChangesPanel();
    void loadHistoricalDiffPanel();
    void loadPreMergeConfidenceLauncher();
  } else if (tab === "files") {
    void loadFilesPanel();
  } else if (tab === "goal") {
    void loadGoalPanel();
  } else if (tab === "plan") {
    void loadPlanPanel();
  } else if (tab === "preview") {
    void loadPreviewPanel();
  }
}

export function scheduleFrequentSurfacePrefetch(): () => void {
  const requestIdle = window.requestIdleCallback;
  const cancelIdle = window.cancelIdleCallback;
  let finished = false;
  let cancelled = false;
  let idleHandle: number | null = null;
  let timeoutHandle: number | null = null;
  const run = (): void => {
    if (finished) return;
    finished = true;
    void prefetchFrequentSurfaces().then(() => {
      if (!cancelled) document.documentElement.dataset[SURFACES_PREFETCHED_ATTRIBUTE] = "ready";
    });
  };
  if (typeof requestIdle === "function" && typeof cancelIdle === "function") {
    idleHandle = requestIdle(run, {
      timeout: 750,
    });
  }
  // Chromium may keep requestIdleCallback pending during startup observers or
  // animation work. The same bounded timer guarantees the frequent overlays
  // and lightweight settings shell are ready without pulling in heavyweight
  // settings sections or workspace tools.
  timeoutHandle = window.setTimeout(run, 750);
  return () => {
    finished = true;
    cancelled = true;
    if (idleHandle !== null && typeof cancelIdle === "function") {
      cancelIdle(idleHandle);
    }
    if (timeoutHandle !== null) window.clearTimeout(timeoutHandle);
  };
}
