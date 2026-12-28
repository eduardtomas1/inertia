import { Ellipsis, ExternalLink, EyeOff, GitPullRequest, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { PullRequestFollow } from "@shared/pull-request-follow";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { formatRelativeTime, formatWorkAge } from "../../lib/format";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import { HintButton } from "../HintButton";
import { IconButton } from "../ui";
import { useChatDetailsLayer } from "../workspace-header/details/chatDetailsLayer";
import type { FollowTarget } from "./followActions";
import { useFollowEvidence } from "./useFollowEvidence";

function lastChecked(follow: PullRequestFollow): string {
  if (!follow.lastSuccessfulAt) return "Status unavailable";
  const age = formatWorkAge(follow.lastSuccessfulAt);
  return `Last checked ${age}${/^\d+[mhd]$/u.test(age) ? " ago" : ""}`;
}

function status(follow: PullRequestFollow, now: number): string {
  if (follow.state === "merged") return "Merged";
  if (follow.state === "closed") return "Closed";
  if (follow.problem === "head-changed") return "Checking new commit";
  if (follow.problem || !follow.nextPollAt || Date.parse(follow.nextPollAt) <= now) return lastChecked(follow);
  if (follow.alertReason) return follow.alertReason;
  if (follow.conflict) return "Merge conflict";
  if (follow.review === "changes-requested") return "Changes requested";
  if (follow.unresolved) return "Unresolved review";
  if (follow.review === "required") return "Review required";
  if (follow.checkProblems.some(({ state }) => state === "approval")) return "Check needs approval";
  switch (follow.required) {
    case "pending": return "Checks running";
    case "passed": return "Required checks passed";
    case "failed": return "Required check failed";
    case "missing": return "Required check missing";
    case "none": return "No required checks";
    case "unknown": return "Checks unknown";
  }
}

function hint(follow: PullRequestFollow): string {
  const identity = `${follow.repository}#${follow.number}`;
  if (follow.state !== "open") return `${identity} is ${follow.state}. Following stopped. Open on GitHub.`;
  const reason = {
    "signed-out": "Sign in to GitHub CLI, then retry from the menu.",
    "rate-limited": "GitHub rate limit reached.",
    unavailable: "Check GitHub CLI access and repository permissions, then retry from the menu.",
    incomplete: "GitHub returned incomplete evidence. Retry from the menu.",
    "head-changed": "The commit changed during the last check.",
  };
  if (!follow.problem) return `View evidence for ${identity} at ${follow.head.slice(0, 8)}`;
  const retry = follow.nextPollAt && Date.parse(follow.nextPollAt) > Date.now()
    ? ` Retrying ${formatRelativeTime(follow.nextPollAt)}.` : "";
  return `${identity} · ${reason[follow.problem]}${retry}`;
}

type Choice = "github" | "refresh" | "unfollow";

function FollowMenu({ id, anchor, follow, onClose, onSelect }: {
  id: string;
  anchor: HTMLButtonElement;
  follow: PullRequestFollow;
  onClose: (restore: boolean) => void;
  onSelect: (choice: Choice) => void;
}): React.JSX.Element {
  const menu = useRef<HTMLDivElement>(null);
  useChatDetailsLayer(anchor, menu, onClose);
  useEffect(() => {
    menu.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  return createPortal(
    <div id={id} ref={menu} data-chat-details-layer role="menu" aria-label="Pull request actions"
      className="conversation-menu chat-details-editor-menu" style={{ position: "fixed" }}
      onKeyDown={(event) => navigateMenuItems(event, '[role="menuitem"]')}>
      <button type="button" role="menuitem" onClick={() => onSelect("github")}>
        <ExternalLink size={14} aria-hidden="true" /><span>Open on GitHub</span>
      </button>
      {follow.state === "open" && <button type="button" role="menuitem" onClick={() => onSelect("refresh")}>
        <RefreshCw size={14} aria-hidden="true" /><span>{follow.problem ? "Retry" : "Refresh"}</span>
      </button>}
      <button type="button" role="menuitem" onClick={() => onSelect("unfollow")}>
        <EyeOff size={14} aria-hidden="true" /><span>{follow.state === "open" ? "Stop following" : "Remove link"}</span>
      </button>
    </div>, document.body,
  );
}

export function PullRequestRow(target: FollowTarget): React.JSX.Element {
  const { follow } = target;
  const now = useMinuteClock(follow.state === "open");
  const { action, openEvidence, dialog, error, busy } = useFollowEvidence(target);
  const trigger = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const menuId = useId();
  const closeMenu = useCallback((restore: boolean) => {
    setAnchor(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }, []);
  const label = busy ? "Checking…" : status(follow, now);
  const help = follow.problem ? hint(follow) : error ?? hint(follow);
  const tooltip = !error && !follow.problem && follow.alertReason ? `${follow.alertReason}. ${help}` : help;
  return <>
    <div className="chat-details-row-group" data-open={Boolean(anchor) || undefined}>
      <HintButton type="button" className="chat-details-row" hint={tooltip} aria-disabled={busy} aria-busy={busy}
        aria-label={`PR #${follow.number} · ${label}. ${help}`}
        onClick={(event) => {
          if (follow.state !== "open") return void action("github");
          const card = event.currentTarget.closest<HTMLElement>(".chat-details-card");
          void openEvidence(() => card?.focus({ preventScroll: true }));
        }}>
        <GitPullRequest size={16} className="chat-details-row-icon" aria-hidden="true" />
        <span className="chat-details-row-label">PR #{follow.number}<span className="chat-details-pr-state"> · {label}</span></span>
      </HintButton>
      <IconButton ref={trigger} label="Pull request actions" className="chat-details-row-action"
        aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-controls={anchor ? menuId : undefined}
        aria-disabled={busy} onClick={(event) => { if (!busy) setAnchor(anchor ? null : event.currentTarget); }}>
        <Ellipsis size={16} aria-hidden="true" />
      </IconButton>
      {anchor && <FollowMenu id={menuId} anchor={anchor} follow={follow} onClose={closeMenu}
        onSelect={(choice) => {
          closeMenu(true);
          if (choice === "unfollow") anchor.closest<HTMLElement>(".chat-details-card")?.focus({ preventScroll: true });
          void action(choice);
        }} />}
    </div>
    {error && <div role="alert" className="chat-details-pr-error">{error}</div>}
    {dialog}
  </>;
}
