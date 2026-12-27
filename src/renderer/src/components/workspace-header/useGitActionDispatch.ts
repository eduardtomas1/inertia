import type { GitStatusSnapshot } from "@shared/contracts";

import { resolveQuickAction, type GitQuickAction } from "../../utils/gitActionsControl";
import type { HeaderGitActionId } from "../../utils/headerGitActions";
import { loadCommitDialog } from "../lazySurfaceLoaders";
import { loadWorkspaceGitActionMenu } from "./gitActionMenuLoader";

export interface GitActionHandlers {
  onCommit: () => void;
  onPush: () => void;
  onPull: () => void;
  onFetch?: (() => void) | undefined;
  onOpenPullRequest: () => void;
  onPushAndCreatePullRequest: () => void;
  onOpenBranches: () => void;
  onRefreshStatus?: (() => void) | undefined;
}

export type GitActionOrigin = "menu" | "quick-action";

interface GitActionDispatch {
  quickAction: GitQuickAction;
  runAction: (action: HeaderGitActionId) => void;
  runQuickAction: () => void;
  preloadQuickAction: () => void;
  preloadMenu: () => void;
  onMenuOpen: () => void;
}

export function useGitActionDispatch(
  status: GitStatusSnapshot,
  busy: boolean,
  handlers: GitActionHandlers,
  onBeforeRun?: (origin: GitActionOrigin) => void,
): GitActionDispatch {
  const quickAction = resolveQuickAction(status, busy);
  return {
    quickAction,
    runAction: (action) => {
      onBeforeRun?.("menu");
      if (action === "commit") handlers.onCommit();
      else if (action === "fetch") handlers.onFetch?.();
      else if (action === "pull") handlers.onPull();
      else if (action === "push") handlers.onPush();
      else handlers.onOpenPullRequest();
    },
    runQuickAction: () => {
      if (quickAction.disabled) return;
      onBeforeRun?.("quick-action");
      if (quickAction.kind === "commit") handlers.onCommit();
      else if (quickAction.kind === "push") handlers.onPush();
      else if (quickAction.kind === "pull") handlers.onPull();
      else if (quickAction.kind === "push_pull_request") handlers.onPushAndCreatePullRequest();
      else if (quickAction.kind === "create_branch") handlers.onOpenBranches();
    },
    preloadQuickAction: () => {
      if (quickAction.kind === "commit") void loadCommitDialog();
    },
    preloadMenu: () => void loadWorkspaceGitActionMenu(),
    onMenuOpen: () => handlers.onRefreshStatus?.(),
  };
}
