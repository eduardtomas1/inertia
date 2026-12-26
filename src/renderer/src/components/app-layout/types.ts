import type {
  Conversation,
  Project,
  ProjectAction,
  WorkspaceRun,
} from "@shared/contracts";
import type { MessageSearchHit, MessageSearchTarget } from "@shared/message-search";

import type { useAppUpdate } from "../../app-update";
import type { AppView } from "../../appView";
import type { useInertiaConnection } from "../../hooks/useInertiaConnection";
import type { useWorkspaceLayout } from "../../hooks/useWorkspaceLayout";
import type { useWorkspaceTools } from "../../hooks/useWorkspaceTools";
import type { NewConversationLocation } from "../../lib/newConversation";
import type { CommandRunner } from "../../lib/runtimeCommands";
import type { SettingsSection, SettingsTarget } from "../../lib/settingsTarget";
import type { SplitDropZone } from "../../utils/splitConversation";
import type { SplitDropPlan, SplitPaneOwner } from "../../utils/splitLayout";

export type Connection = ReturnType<typeof useInertiaConnection>;
export type AppUpdate = ReturnType<typeof useAppUpdate>;
export type WorkspaceLayout = ReturnType<typeof useWorkspaceLayout>;

export type RepositoryState = Pick<
  ReturnType<typeof useWorkspaceTools>,
  | "gitStatus"
  | "branches"
  | "branchesLoading"
  | "branchesError"
  | "reviewStates"
  | "projectActions"
  | "loadCommitReview"
  | "discardCommitReview"
  | "commitReviewRevision"
>;

export interface PanePlacement {
  splitConversationIds: ReadonlySet<string>;
  splitViewFull: boolean;
  detachedConversationIds: ReadonlySet<string>;
  detachedChatLimitReached: boolean;
}

export interface AppLayoutActions {
  setView: (view: AppView) => void;
  run: CommandRunner;
  importProject: () => Promise<void>;
  openGlobalChat: () => void;
  openNoProjectChat: () => void;
  selectProject: (project: Project) => void;
  selectConversation: (conversation: Conversation) => void;
  selectMessage: (hit: MessageSearchHit, signal?: AbortSignal) => Promise<boolean>;
  openLibraryAnswer: (target: MessageSearchTarget) => Promise<boolean>;
  openConversationInSplit: (conversation: Conversation) => void;
  openConversationInWindow: (conversation: Conversation) => void;
  closeConversationSplit: (conversation: Conversation) => void;
  planConversationDrop: (
    conversationId: string,
    target: SplitPaneOwner,
    zones: readonly SplitDropZone[],
  ) => SplitDropPlan | null;
  dropConversationInSplit: (conversationId: string, plan: SplitDropPlan) => void;
  openProviderSetup: (providerId: Conversation["providerId"]) => void;
  openBackendSetup: (profileId: string) => void;
  openProjectSettings: (projectId: string) => void;
  openSettingsSection: (section: SettingsSection) => void;
  openSettings: (target?: SettingsTarget) => void;
  closeSettings: () => void;
  createConversation: (
    project?: Project | null,
    location?: NewConversationLocation,
    options?: { draft?: string },
  ) => void;
  openProjectPath: (
    request: Parameters<typeof window.inertia.openProjectPath>[0],
  ) => void;
  loadBranches: () => void;
  mutateBranch: (
    type: "git.branch.create" | "git.branch.switch",
    name: string,
    remote?: boolean,
  ) => void | Promise<void>;
  refreshGitStatus: () => void;
  mutateRemote: (type: "git.fetch" | "git.pull" | "git.push") => Promise<void>;
  commit: (
    message: string,
    push: boolean,
    paths: string[],
  ) => Promise<void>;
  runProjectAction: (action: ProjectAction) => void;
  acknowledgeActivity: (
    activity: Pick<WorkspaceRun, "id" | "label">,
  ) => void;
  dismissActivity: (
    activity: Pick<WorkspaceRun, "id" | "label">,
  ) => void;
}
