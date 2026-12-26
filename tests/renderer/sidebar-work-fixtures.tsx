import { fireEvent, render, screen } from "@testing-library/react";
import { Profiler, useMemo } from "react";
import { vi } from "vitest";

import { Sidebar } from "../../src/renderer/src/components/Sidebar";
import {
  SidebarGroupActionsContext,
  SidebarGroupActionsProvider,
  SidebarGroupConversationsContext,
  type SidebarGroupActions,
} from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import { SidebarProfilesContext } from "../../src/renderer/src/components/sidebar/SidebarProfiles";
import type { SidebarProps } from "../../src/renderer/src/components/sidebar/SidebarProps";
import type { ProfileActions } from "../../src/renderer/src/components/sidebar/profilePresentation";
import { WORK_SCOPE_STORAGE_KEY, useWorkScope } from "../../src/renderer/src/hooks/useWorkScope";
import type {
  AppSnapshot,
  ConversationShell,
  Project,
  WorkspaceRun,
} from "../../src/shared/contracts";
import { defaultSettings } from "../../src/shared/contracts";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import type { ProjectProfile } from "../../src/shared/project-profiles";

const NO_PROFILE_ACTIONS: ProfileActions = {
  create: vi.fn(() => Promise.resolve()),
  update: vi.fn(),
  setProject: vi.fn(() => Promise.resolve()),
  move: vi.fn(),
  remove: vi.fn(),
};

export const SIDEBAR_WORK_SECTIONS_STORAGE_KEY = "inertia:sidebar:work-sections:v1";

export const project: Project = {
  id: "project-studio",
  name: "Studio",
  path: "/workspace/acme-monorepo/apps/studio",
  normalizedPath: "/workspace/acme-monorepo/apps/studio",
  repositoryIdentity: "git:/workspace/acme-monorepo/.git",
  repositoryRoot: "/workspace/acme-monorepo",
  repositoryRelativePath: "apps/studio",
  groupingMode: null,
  gitRepositoryLimit: 128,
  color: "#5661d8",
  status: "working",
  createdAt: new Date(2026, 7, 1, 9).toISOString(),
  updatedAt: new Date(2026, 7, 11, 9).toISOString(),
};

export function conversation(
  id: string,
  title: string,
  updatedAt: Date,
  overrides: Partial<ConversationShell> = {},
): ConversationShell {
  const providerId = overrides.providerId ?? "codex";
  return {
    id,
    projectId: project.id,
    title,
    providerId,
    modelSelection: providerNativeModelSelection({ providerId }),
    continuationIdentity: null,
    model: "",
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    status: "idle",
    attentionKind: null,
    branch: null,
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: updatedAt.toISOString(),
    pinnedAt: null,
    snoozedUntil: null,
    createdAt: updatedAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
    ...overrides,
  };
}

export function snapshot(
  conversations: ConversationShell[],
  runs: WorkspaceRun[] = [],
  projects: Project[] = [project],
): AppSnapshot {
  return {
    projects,
    conversations,
    runs,
    providers: [],
    settings: {
      ...defaultSettings,
      providerIdentityLabels: {
        codex: "OpenAI",
        claude: "Anthropic",
      },
    },
    activeProjectId: project.id,
    activeConversationId: conversations[0]?.id ?? null,
  };
}

export function dismissedRun(conversation: ConversationShell): WorkspaceRun {
  return {
    id: `run-${conversation.id}`,
    kind: "agent",
    projectId: conversation.projectId,
    conversationId: conversation.id,
    actionId: null,
    label: conversation.title,
    detail: null,
    status: "failed",
    attentionState: "dismissed",
    canStop: false,
    port: null,
    startedAt: conversation.updatedAt,
    finishedAt: new Date(Date.parse(conversation.updatedAt) + 60_000).toISOString(),
  };
}

export function ScopedSidebar({
  collapsed = false,
  platform = "linux",
  profileActions = NO_PROFILE_ACTIONS,
  ...props
}: SidebarProps & { collapsed?: boolean; platform?: string; profileActions?: ProfileActions }) {
  const workScope = useWorkScope(props.snapshot, props.snapshot?.activeProjectId ?? null, profileActions.setProject);
  const confirmDelete = props.snapshot?.settings.confirmDestructiveActions ?? true;
  const profiles = useMemo(
    () => ({ platform, workScope, actions: profileActions, confirmDelete }),
    [confirmDelete, platform, profileActions, workScope],
  );
  return (
    <SidebarProfilesContext.Provider value={profiles}>
      {collapsed ? null : <Sidebar {...props} />}
    </SidebarProfilesContext.Provider>
  );
}

type GroupRun = Parameters<typeof SidebarGroupActionsProvider>[0]["run"];

export function renderSidebar(
  conversations: ConversationShell[],
  onSelectConversation = vi.fn(),
  runs: WorkspaceRun[] = [],
  options: {
    projects?: Project[];
    splitConversationId?: string | null;
    detachedConversationIds?: ReadonlySet<string>;
    dailyWorkOpen?: boolean;
    view?: "workspace" | "settings" | "tasks" | "schedules" | "library" | "home";
    tasksShortcut?: string;
    settingsShortcut?: string;
    groupActions?: SidebarGroupActions;
    groupRun?: GroupRun;
    onRender?: () => void;
    projectProfiles?: ProjectProfile[];
    profileActions?: ProfileActions;
    platform?: string;
  } = {},
) {
  window.localStorage.removeItem(WORK_SCOPE_STORAGE_KEY);
  const onSnoozeConversation = vi.fn();
  const onOpenDailyWork = vi.fn();
  const onClose = vi.fn();
  const onViewChange = vi.fn();
  const sidebarProps = {
    connectionStatus: "online" as const,
    view: options.view ?? "workspace" as const,
    open: true,
    busy: false,
    layoutWidth: 276,
    onClose,
    onViewChange,
    onOpenHome: vi.fn(),
    onImportProject: vi.fn(),
    onSelectConversation,
    splitConversationIds: new Set(options.splitConversationId ? [options.splitConversationId] : []),
    detachedConversationIds: options.detachedConversationIds,
    onOpenConversationInSplit: vi.fn(),
    onCloseConversationSplit: vi.fn(),
    onCreateConversation: vi.fn(),
    onChooseNewChatProject: vi.fn(),
    onOpenMultiSpawn: vi.fn(),
    onOpenDailyWork,
    tasksShortcut: options.tasksShortcut,
    settingsShortcut: options.settingsShortcut,
    dailyWorkOpen: options.dailyWorkOpen ?? false,
    onRenameConversation: vi.fn(),
    onPinConversation: vi.fn(),
    onSnoozeConversation,
    onArchiveConversation: vi.fn(),
    onSettleConversation: vi.fn(),
    onRestoreConversation: vi.fn(),
    onUnarchiveConversation: vi.fn(),
    onDeleteConversation: vi.fn(),
    onAcknowledgeRun: vi.fn(),
    onDismissRun: vi.fn(),
    onOpenProject: vi.fn(),
    onRenameProject: vi.fn(),
    onSetProjectGrouping: vi.fn(),
    onSetProjectGitRepositoryLimit: vi.fn(),
    onRemoveProject: vi.fn(),
  };
  const profileProps = {
    ...(options.profileActions ? { profileActions: options.profileActions } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
  };
  const initialSnapshot: AppSnapshot = {
    ...snapshot(conversations, runs, options.projects),
    ...(options.projectProfiles ? { projectProfiles: options.projectProfiles } : {}),
  };
  const onRender = options.onRender ?? (() => undefined);
  const onCreateGroupChat = vi.fn();
  const { groupRun } = options;
  const tree = (current: AppSnapshot, collapsed: boolean): React.JSX.Element => {
    const sidebar = (
      <Profiler id="sidebar" onRender={onRender}>
        <ScopedSidebar snapshot={current} collapsed={collapsed} {...sidebarProps} {...profileProps} />
      </Profiler>
    );
    if (groupRun) {
      return (
        <SidebarGroupActionsProvider snapshot={current} run={groupRun} createConversation={onCreateGroupChat}>
          {sidebar}
        </SidebarGroupActionsProvider>
      );
    }
    return options.groupActions ? (
      <SidebarGroupConversationsContext.Provider value={current.conversations}>
        {sidebar}
      </SidebarGroupConversationsContext.Provider>
    ) : sidebar;
  };
  const view = render(tree(initialSnapshot, false), groupRun ? undefined : {
    wrapper: ({ children }) => (
      <SidebarGroupActionsContext.Provider value={options.groupActions ?? null}>
        {children}
      </SidebarGroupActionsContext.Provider>
    ),
  });
  return {
    props: sidebarProps,
    onCreateConversation: sidebarProps.onCreateConversation,
    onRenameConversation: sidebarProps.onRenameConversation,
    onRenameProject: sidebarProps.onRenameProject,
    onChooseNewChatProject: sidebarProps.onChooseNewChatProject,
    onSelectConversation,
    onSnoozeConversation,
    onOpenDailyWork,
    onClose,
    onViewChange,
    onCreateGroupChat,
    rerenderSnapshot(nextSnapshot: AppSnapshot, collapsed = false) {
      view.rerender(tree(nextSnapshot, collapsed));
    },
    ...view,
  };
}

export function openSearch(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  return screen.getByRole("searchbox", { name: "Search projects and conversations" });
}

export function runningRun(conversation: ConversationShell): WorkspaceRun {
  return {
    ...dismissedRun(conversation),
    status: "running",
    attentionState: "acknowledged",
    canStop: true,
    finishedAt: null,
  };
}
