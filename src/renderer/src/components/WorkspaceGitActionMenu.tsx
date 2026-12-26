import { useEffect, useRef } from "react";
import {
  CloudDownload,
  CloudUpload,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  RefreshCw,
} from "lucide-react";

import type { GitStatusSnapshot } from "@shared/contracts";
import {
  gitSyncSummary,
  type HeaderGitActionId,
} from "../utils/headerGitActions";
import {
  buildMenuItems,
  gitMenuWarning,
} from "../utils/gitActionsControl";
import { loadCommitDialog } from "./lazySurfaceLoaders";
import { HintButton } from "./HintButton";
import "./workspace-git-menus.css";
import { navigateMenuItems } from "../utils/menuKeyboard";
import { TooltipText } from "./TooltipText";

type WorkspaceGitActionMenuProps = {
  status: GitStatusSnapshot;
  busy: boolean;
  notice?: string | null;
  embedded?: boolean;
  id?: string;
  onAction: (action: HeaderGitActionId) => void;
  onOpenBranches?: () => void;
  onOpenHistory?: () => void;
};

const actionIcons = { fetch: RefreshCw, commit: GitCommitHorizontal, pull: CloudDownload, push: CloudUpload, "pull-request": GitPullRequest };

export default function WorkspaceGitActionMenu({
  status,
  busy,
  notice = null,
  embedded = false,
  id = "workspace-header-git-menu",
  onAction,
  onOpenBranches,
  onOpenHistory,
}: WorkspaceGitActionMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const items = buildMenuItems(status, busy);
  const warning = gitMenuWarning(status);
  useEffect(() => {
    if (embedded) return;
    const timer = window.setTimeout(() => {
      menuRef.current?.querySelector<HTMLElement>(
        '[role="menuitem"]',
      )?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [embedded]);
  const actions = (
    <>
      {items.map((action) => {
        const Icon = actionIcons[action.id];
        return (
          <HintButton
            role="menuitem"
            key={action.id}
            aria-disabled={action.disabled || undefined}
            hint={action.detail}
            onFocus={() => {
              if (action.id === "commit") void loadCommitDialog();
            }}
            onClick={() => {
              if (!action.disabled) onAction(action.id);
            }}
          >
            <Icon size={14} />
            <span>{action.label}</span>
          </HintButton>
        );
      })}
      {onOpenBranches && (
        <button
          type="button"
          role="menuitem"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onOpenBranches();
          }}
        >
          <GitBranch size={14} />
          <span>{status.branch ? "Switch branch" : "Create branch"}</span>
        </button>
      )}
      {onOpenHistory && (
        <button type="button" role="menuitem" onClick={onOpenHistory}>
          <History size={14} aria-hidden="true" />
          <span>History…</span>
        </button>
      )}
      {warning && <p className="git-menu-note is-warning">{warning}</p>}
      {notice && <p className="git-menu-note is-error" role="status">{notice}</p>}
    </>
  );
  if (embedded) {
    return <div className="git-action-group" role="group" aria-label="Git actions">{actions}</div>;
  }
  return (
    <div
      ref={menuRef}
      className="header-popover git-action-popover"
      id={id}
      role="menu"
      aria-label="Git actions"
      onKeyDown={navigateMenuItems}
    >
      <div className="git-overview">
        <div className="git-overview-heading"><GitBranch size={14} aria-hidden="true" /><strong><TooltipText tooltip={status.branch ?? "Detached HEAD"}>{status.branch ?? "Detached HEAD"}</TooltipText></strong></div>
        {status.upstream && (
          <div className="git-overview-detail">
            <span><TooltipText tooltip={status.upstream}>Tracking {status.upstream}</TooltipText></span>
            <span>{status.ahead} outgoing</span>
            <span>{status.behind} incoming</span>
          </div>
        )}
        <div className="git-overview-summary" role="status">{busy ? "Git operation in progress…" : gitSyncSummary(status)}</div>
      </div>
      <div role="separator" />
      {actions}
    </div>
  );
}
