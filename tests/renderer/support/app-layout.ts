import { createRef, type ComponentProps } from "react";

import type { AppLayout } from "../../../src/renderer/src/components/AppLayout";
import { PendingInteractionStore } from "../../../src/renderer/src/utils/pendingInteractionStore";
import { defaultSettings, type Conversation, type Project } from "../../../src/shared/contracts";

type LayoutProps = ComponentProps<typeof AppLayout>;

export function appLayoutProps(project: Project, conversation: Conversation): LayoutProps {
  const run: LayoutProps["actions"]["run"] = () => new Promise(() => undefined);
  return {
    platform: "darwin",
    documentActive: true,
    documentVisible: true,
    settings: defaultSettings,
    connection: {
      snapshot: null,
      runtimeGeneration: "generation",
      status: "online",
      error: null,
      runtimeStopped: null,
      restartRuntime: async () => undefined,
      databaseRecoveryNotice: null,
      dismissDatabaseRecoveryNotice: () => undefined,
      clearError: () => undefined,
      sendCommand: () => new Promise(() => undefined),
      subscribe: () => () => undefined,
      pendingInteractions: new PendingInteractionStore(),
    },
    appUpdate: {} as LayoutProps["appUpdate"],
    providerQuotaNotices: { notices: [] } as unknown as LayoutProps["providerQuotaNotices"],
    workspaceLayout: {
      sidebarOpen: false,
      setSidebarOpen: () => undefined,
      sidebarCollapsed: true,
      setSidebarCollapsed: () => undefined,
      mobileNavigation: false,
      toolsVisible: false,
      panelPresentation: "inline",
      appShellRef: createRef(),
      workspaceBodyRef: createRef(),
      appShellStyle: {},
      workspaceBodyStyle: {},
      sidebar: { value: 276, max: 400, onChange: () => undefined, onCommit: () => undefined },
    } as unknown as LayoutProps["workspaceLayout"],
    view: "workspace",
    busyAction: null,
    visibleError: null,
    setActionError: () => undefined,
    overlays: {
      commitDialogOpen: false,
      dailyWorkOpen: false,
      paletteOpen: false,
      helpOpen: false,
      tasksFocusAddRequest: 0,
    } as LayoutProps["overlays"],
    project,
    conversation,
    headerConversation: conversation,
    placement: {
      splitConversationIds: new Set(),
      splitViewFull: false,
      detachedConversationIds: new Set(),
      detachedChatLimitReached: false,
    },
    mainWindowTargetActions: {} as LayoutProps["mainWindowTargetActions"],
    conversationSuppressedInMain: false,
    scenePanel: {} as LayoutProps["scenePanel"],
    workspaceToolsUnavailableReason: null,
    repository: { gitStatus: null, branches: [], projectActions: [], reviewStates: [] } as unknown as LayoutProps["repository"],
    multiSpawn: { open: false } as LayoutProps["multiSpawn"],
    scene: {
      tools: null,
      chat: {
        project, conversation,
        followedPullRequest: conversation.pullRequestFollow && {
          projectId: project.id, conversationId: conversation.id, follow: conversation.pullRequestFollow, run,
        },
      },
    } as unknown as LayoutProps["scene"],
    request: () => new Promise(() => undefined),
    providerAuth: { provider: null } as unknown as LayoutProps["providerAuth"],
    actions: { run } as unknown as LayoutProps["actions"],
  };
}
