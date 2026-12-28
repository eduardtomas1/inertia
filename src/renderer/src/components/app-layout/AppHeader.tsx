import { useLayoutEffect, useRef } from "react";
import type { DetectedEditor, EditorId } from "@shared/editor-ids";
import type { AppSettings, Conversation, Project } from "@shared/contracts";

import type { AppView } from "../../appView";
import type { ConversationCommands } from "../../hooks/useConversationCommands";
import type { WorkspacePanelActions } from "../../hooks/useWorkspaceLayout";
import type { AppShortcutLabels } from "../../utils/appShortcutLabel";
import { conversationLinkedTask } from "../../utils/conversationLinkedTask";
import { WorkspaceHeader, type HeaderConversationMenu } from "../WorkspaceHeader";
import type { WorkspaceSceneProps } from "../WorkspaceScene";
import type { AppLayoutActions, Connection, PanePlacement, RepositoryState, WorkspaceLayout } from "./types";
import type { GitDialogsController } from "./useGitDialogs";

export function AppHeader({
  shortcutLabel,
  settings,
  connection,
  view,
  layout,
  project,
  conversation,
  headerConversation,
  isServerConversation,
  scene,
  scenePanel,
  repository,
  gitDialogs,
  busy,
  filesAvailable,
  detectedEditors,
  placement,
  conversationCommands,
  onOpenTask,
  onCommit,
  actions,
}: {
  shortcutLabel: AppShortcutLabels;
  settings: AppSettings;
  connection: Connection;
  view: AppView;
  layout: WorkspaceLayout;
  project: Project | null;
  conversation: Conversation | null;
  headerConversation: Conversation | null;
  isServerConversation: boolean;
  scene: WorkspaceSceneProps;
  scenePanel: WorkspacePanelActions;
  repository: RepositoryState;
  gitDialogs: GitDialogsController;
  busy: boolean;
  filesAvailable: boolean;
  detectedEditors: readonly DetectedEditor[];
  placement: PanePlacement;
  conversationCommands: ConversationCommands;
  onOpenTask: (id: string) => void;
  onCommit: () => void;
  actions: AppLayoutActions;
}): React.JSX.Element {
  const { snapshot } = connection;
  const { sidebarCollapsed, setSidebarCollapsed, setSidebarOpen, mobileNavigation } = layout;
  const { tools } = scene;
  const { row } = conversationCommands;
  const { detachedConversationIds, ...panes } = placement;
  const savedConversation = isServerConversation ? headerConversation : null;
  const currentOwnerRef = useRef(gitDialogs.owner);
  useLayoutEffect(() => {
    currentOwnerRef.current = gitDialogs.owner;
  }, [gitDialogs.owner]);
  const openCheckout = (
    target: { action: "open-externally" | "reveal" } | { action: "open-in-editor"; editor: EditorId },
  ): void => {
    if (!project) return;
    actions.openProjectPath({
      projectId: project.id,
      ...(conversation ? { conversationId: conversation.id } : {}),
      relativePath: ".",
      ...target,
    });
  };
  const mutateRemote = (type: Parameters<AppLayoutActions["mutateRemote"]>[0]): void => {
    void actions.mutateRemote(type).catch(() => undefined);
  };
  const openProjectSettings = project
    ? () => actions.openProjectSettings(project.id)
    : undefined;
  const conversationMenu: HeaderConversationMenu | null = savedConversation
    ? {
        ...conversationCommands.menu,
        projectPath: project?.path,
        onMarkUnread: () => row.onMarkConversationUnread(savedConversation),
        onRegenerateTitle: () => row.onRegenerateConversationTitle(savedConversation),
        ...(openProjectSettings ? { onProjectSettings: openProjectSettings } : {}),
        activeConversationId: snapshot?.activeConversationId ?? null,
        ...panes,
        isDetached: detachedConversationIds.has(savedConversation.id),
        runs: snapshot?.runs ?? [],
        onAcknowledgeRun: actions.acknowledgeActivity,
        onDismissRun: actions.dismissActivity,
        onOpenConversationInSplit: actions.openConversationInSplit,
        onOpenConversationInWindow: actions.openConversationInWindow,
        onCloseConversationSplit: actions.closeConversationSplit,
      }
    : null;

  return (
    <WorkspaceHeader
      project={project}
      conversation={headerConversation}
      isServerConversation={isServerConversation}
      details={scene.chatDetails}
      followedPullRequest={scene.chat.followedPullRequest}
      usage={tools?.usage.usage ?? null}
      onOpenUsage={() => scenePanel.openSurface("usage")}
      contextCompaction={tools?.contextCompaction}
      view={view}
      sidebarCollapsed={sidebarCollapsed}
      sidebarShortcut={shortcutLabel("toggle-sidebar")}
      compact={mobileNavigation}
      gitStatus={repository.gitStatus}
      gitNotice={tools?.gitNotice ?? null}
      branches={repository.branches}
      branchesLoading={repository.branchesLoading}
      branchesError={repository.branchesError}
      actions={repository.projectActions}
      runs={tools?.runs ?? null}
      busy={busy}
      checkoutPath={headerConversation?.worktreePath ?? project?.path ?? null}
      filesAvailable={filesAvailable}
      preferredEditor={settings.preferredEditor}
      detectedEditors={detectedEditors}
      conversationMenu={conversationMenu}
      linkedTask={view === "workspace"
        ? conversationLinkedTask(snapshot?.todos, savedConversation?.id ?? null)
        : null}
      onOpenTask={onOpenTask}
      onOpenSidebar={() => {
        if (mobileNavigation) setSidebarOpen(true);
        else setSidebarCollapsed((collapsed) => !collapsed);
      }}
      onOpenSettings={() => actions.openSettings()}
      onCloseSettings={actions.closeSettings}
      {...(project ? {
        onCreateConversationInProject: () => actions.createConversation(project),
      } : {})}
      {...(savedConversation ? {
        onRenameConversation: (title: string) => row.onRenameConversation(savedConversation, title),
      } : {})}
      onOpenFolder={() => openCheckout({ action: "open-externally" })}
      onRevealFolder={() => openCheckout({ action: "reveal" })}
      onOpenFiles={() => scenePanel.openSurface("files")}
      onOpenChanges={() => scenePanel.openSurface("changes")}
      onOpenInEditor={(editor) => openCheckout({ action: "open-in-editor", editor })}
      {...(openProjectSettings ? { onAddAction: openProjectSettings } : {})}
      onRefreshBranches={actions.loadBranches}
      onSwitchBranch={(name, remote) =>
        actions.mutateBranch("git.branch.switch", name, remote)}
      onCreateBranch={(name) =>
        actions.mutateBranch("git.branch.create", name)}
      onCommit={onCommit}
      onRunAction={actions.runProjectAction}
      onCreateConversationOnBranch={(branch) =>
        actions.createConversation(project, { kind: "branch", branch })}
      onCreateConversationInWorktree={() => {
        if (conversation?.worktreePath) {
          actions.createConversation(project, {
            kind: "worktree",
            branch: repository.gitStatus?.branch ?? conversation.branch,
            path: conversation.worktreePath,
          });
        }
      }}
      onCreateConversationInIsolatedWorktree={() =>
        actions.createConversation(project, {
          kind: "isolated-worktree",
        })}
      onOpenPullRequest={gitDialogs.openPullRequest}
      onPushAndCreatePullRequest={() => {
        const { owner, openPullRequest } = gitDialogs;
        void actions.mutateRemote("git.push")
          .then(() => { if (currentOwnerRef.current === owner) openPullRequest(); })
          .catch(() => undefined);
      }}
      onFetch={() => mutateRemote("git.fetch")}
      onPull={() => mutateRemote("git.pull")}
      onPush={() => mutateRemote("git.push")}
      onRefreshGitStatus={actions.refreshGitStatus}
      onOpenGitHistory={gitDialogs.openHistory}
    />
  );
}
