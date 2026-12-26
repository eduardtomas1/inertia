import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef } from "react";
import {
  ArrowDownUp,
  ChevronDown,
  CloudDownload,
  CloudUpload,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  GitPullRequest,
} from "lucide-react";
import type { GitStatusSnapshot } from "@shared/contracts";

import { useDismissibleMenu } from "../../hooks/useDismissibleMenu";
import { useFocusOutDismiss } from "./useFocusOutDismiss";
import { TooltipButton } from "../TooltipButton";
import type { GitQuickAction } from "../../utils/gitActionsControl";
import { HeaderMenuGroup } from "./HeaderMenuGroup";
import type { HeaderControlPresentation } from "./ProjectActionsControl";
import { useGitActionDispatch } from "./useGitActionDispatch";
import { lazySurface } from "../lazySurface";
import { loadWorkspaceGitActionMenu } from "../lazySurfaceLoaders";
import { SurfaceFailureMenuItem, SurfaceFailurePopover } from "../surfaceFailure";

const WorkspaceGitActionMenu = lazySurface(loadWorkspaceGitActionMenu, ({ embedded }, retry) => {
  const Failure = embedded ? SurfaceFailureMenuItem : SurfaceFailurePopover;
  return <Failure name="The Git menu" onRetry={retry} />;
});

const GIT_STATUS_WINDOW_REFRESH_DEBOUNCE_MS = 250;

export function GitQuickActionIcon({
  quickAction,
  size = 14,
}: {
  quickAction: GitQuickAction;
  size?: number;
}): React.JSX.Element {
  if (quickAction.kind === "pull") return <CloudDownload size={size} aria-hidden="true" />;
  if (quickAction.kind === "push") return <CloudUpload size={size} aria-hidden="true" />;
  if (quickAction.kind === "push_pull_request") return <GitPullRequest size={size} aria-hidden="true" />;
  if (quickAction.kind === "create_branch") return <GitBranchPlus size={size} aria-hidden="true" />;
  if (quickAction.kind === "commit" || quickAction.label === "Commit") {
    return <GitCommitHorizontal size={size} aria-hidden="true" />;
  }
  if (quickAction.label === "Push") return <CloudUpload size={size} aria-hidden="true" />;
  return <ArrowDownUp size={size} aria-hidden="true" />;
}

interface GitActionsControlProps {
  presentation: HeaderControlPresentation;
  status: GitStatusSnapshot;
  busy: boolean;
  notice?: string | null;
  onCommit: () => void;
  onPush: () => void;
  onPull: () => void;
  onFetch?: () => void;
  onOpenPullRequest: () => void;
  onPushAndCreatePullRequest: () => void;
  onOpenBranches: () => void;
  onOpenHistory?: () => void;
  onRefreshStatus?: () => void;
  onRequestMenuClose?: () => void;
}

export function GitActionsControl({
  presentation,
  status,
  busy,
  notice = null,
  onCommit,
  onPush,
  onPull,
  onFetch,
  onOpenPullRequest,
  onPushAndCreatePullRequest,
  onOpenBranches,
  onOpenHistory,
  onRefreshStatus,
  onRequestMenuClose,
}: GitActionsControlProps): React.JSX.Element {
  const hintId = useId();
  const { menu, toggleMenu, dismissMenu, setMenuTrigger, setMenuPopover } =
    useDismissibleMenu<"git">();
  const anchorRef = useRef<HTMLDivElement>(null);
  const dismissOnFocusOut = useCallback(() => dismissMenu("context-change"), [dismissMenu]);
  useFocusOutDismiss(anchorRef, menu !== null && presentation === "toolbar", dismissOnFocusOut);
  const { quickAction, runAction, runQuickAction, preloadQuickAction } = useGitActionDispatch(
    status,
    busy,
    { onCommit, onPush, onPull, onFetch, onOpenPullRequest, onPushAndCreatePullRequest, onOpenBranches },
    (origin) => {
      if (origin === "menu" && menu) dismissMenu("selection");
      onRequestMenuClose?.();
    },
  );
  const quickActionDisabledReason = quickAction.disabled
    ? quickAction.hint ?? "This action is currently unavailable."
    : null;
  const refreshRef = useRef(onRefreshStatus);
  useEffect(() => {
    refreshRef.current = onRefreshStatus;
  });
  useLayoutEffect(() => {
    dismissMenu("context-change");
  }, [dismissMenu, presentation, status.root]);
  useEffect(() => {
    let refreshTimeout: number | null = null;
    const scheduleRefresh = (): void => {
      if (refreshTimeout !== null) window.clearTimeout(refreshTimeout);
      refreshTimeout = window.setTimeout(() => {
        refreshTimeout = null;
        refreshRef.current?.();
      }, GIT_STATUS_WINDOW_REFRESH_DEBOUNCE_MS);
    };
    const handleVisibilityChange = (): void => {
      if (document.visibilityState === "visible") scheduleRefresh();
    };
    window.addEventListener("focus", scheduleRefresh);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      if (refreshTimeout !== null) window.clearTimeout(refreshTimeout);
      window.removeEventListener("focus", scheduleRefresh);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const openBranches = (): void => {
    if (menu) dismissMenu("context-change");
    onRequestMenuClose?.();
    onOpenBranches();
  };
  const historyProps = onOpenHistory ? {
    onOpenHistory: (): void => {
      if (menu) dismissMenu("selection");
      onRequestMenuClose?.();
      onOpenHistory();
    },
  } : {};

  if (presentation === "menu") {
    return (
      <>
        <button
          type="button"
          role="menuitem"
          className="header-menu-item"
          aria-disabled={quickAction.disabled || undefined}
          aria-describedby={quickActionDisabledReason ? hintId : undefined}
          onClick={runQuickAction}
        >
          <GitQuickActionIcon quickAction={quickAction} />
          <span>{quickAction.label}</span>
        </button>
        {quickActionDisabledReason && (
          <p id={hintId} className="header-menu-hint-text">{quickActionDisabledReason}</p>
        )}
        <HeaderMenuGroup label="Git actions" icon={<GitBranch size={14} aria-hidden="true" />}>
          <Suspense fallback={<p className="header-menu-hint-text" role="status">Loading Git actions…</p>}>
            <WorkspaceGitActionMenu
              embedded
              status={status}
              busy={busy}
              notice={notice}
              onAction={runAction}
              onOpenBranches={openBranches}
              {...historyProps}
            />
          </Suspense>
        </HeaderMenuGroup>
      </>
    );
  }

  return (
    <div ref={anchorRef} className="header-split-anchor" data-header-menu="git">
      <div
        className={`header-split${quickAction.disabled ? " is-disabled" : ""}`}
        role="group"
        aria-label="Git actions"
      >
        <TooltipButton
          type="button"
          className="header-split-primary"
          aria-label={quickAction.label}
          aria-disabled={quickAction.disabled || undefined}
          aria-describedby={quickActionDisabledReason ? hintId : undefined}
          tooltip={quickActionDisabledReason ?? quickAction.hint ?? quickAction.label}
          onFocus={preloadQuickAction}
          onPointerEnter={preloadQuickAction}
          onClick={runQuickAction}
        >
          <GitQuickActionIcon quickAction={quickAction} size={16} />
          <span className="header-split-label">{quickAction.label}</span>
        </TooltipButton>
        <TooltipButton
          ref={(node) => setMenuTrigger("git", node)}
          type="button"
          className="header-split-chevron"
          aria-label="More Git actions"
          tooltip="More Git actions"
          aria-expanded={menu === "git"}
          aria-haspopup="menu"
          aria-controls="workspace-header-git-menu"
          onFocus={() => void loadWorkspaceGitActionMenu()}
          onPointerEnter={() => void loadWorkspaceGitActionMenu()}
          onClick={() => {
            if (menu !== "git") onRefreshStatus?.();
            toggleMenu("git");
          }}
        >
          <ChevronDown size={14} aria-hidden="true" />
        </TooltipButton>
      </div>
      {quickActionDisabledReason && (
        <span id={hintId} className="visually-hidden">{quickActionDisabledReason}</span>
      )}
      {menu === "git" && (
        <div ref={(node) => setMenuPopover("git", node)} className="header-split-popover-host">
          <Suspense fallback={<div className="header-popover git-action-popover" role="status">Loading Git actions…</div>}>
            <WorkspaceGitActionMenu
              status={status}
              busy={busy}
              notice={notice}
              onAction={runAction}
              onOpenBranches={openBranches}
              {...historyProps}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
