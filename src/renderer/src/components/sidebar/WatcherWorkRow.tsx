import clsx from "clsx";
import { memo, type ReactNode } from "react";

import type { Conversation } from "@shared/contracts";
import type { WatcherLinkView } from "@shared/watcher";
import { useWatcherDock } from "../../hooks/useWatcherDock";
import { startChatDrag } from "../../utils/chatDrag";
import type { PendingInteractionSource } from "../../utils/pendingInteractionStore";
import { asksYou, needsYou, pullRequestAlertText, workSignal, type SidebarThreadView } from "../../utils/sidebarModel";
import { useWaitingText } from "../../utils/waitingRequests";
import { watcherRowName, watcherUnseenText } from "../../utils/watcherLinks";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { statusLabels, type ThreadRowActions } from "./ActivityThreadRow";
import { WorkStatusDot } from "./WorkStatusDot";

function watcherRowState(link: WatcherLinkView | undefined): string | null {
  if (!link) return null;
  if (link.status === "waking") return "Checking";
  if (link.status === "paused") return "Paused";
  return null;
}

export const WatcherWorkRow = memo(function WatcherWorkRow({
  conversation,
  parentTitle,
  link,
  position,
  setSize,
  active,
  model,
  waiting,
  delegated,
  draggable,
  menuOpen,
  menu,
  renameForm,
  actions,
}: {
  conversation: Conversation;
  parentTitle: string;
  link: WatcherLinkView | undefined;
  position: number;
  setSize: number;
  active: boolean;
  model: SidebarThreadView | undefined;
  waiting: PendingInteractionSource;
  delegated: readonly string[];
  draggable: boolean;
  menuOpen: boolean;
  menu: ReactNode;
  renameForm: ReactNode;
  actions: ThreadRowActions;
}): React.JSX.Element {
  const name = link ? watcherRowName(link.preset) : conversation.title;
  const calls = model !== undefined && needsYou(model);
  const asks = model !== undefined && asksYou(model);
  const alert = asks ? null : pullRequestAlertText(conversation);
  const waitingOn = useWaitingText(waiting, [conversation.id, ...delegated], asks) ?? alert;
  const state = asks ? null : watcherRowState(link);
  const statusLabel = calls || !state ? statusLabels[model?.status ?? "idle"] : null;
  const dock = useWatcherDock(link?.watchedConversationId ?? null);
  const unseen = link ? watcherUnseenText(link, dock) : null;
  const openMenuAt = (anchor: { x: number; y: number }): void => {
    actions.closePreview();
    actions.openMenu(conversation, anchor);
  };
  return (
    <div
      className={clsx("activity-thread is-watcher", (asks || alert) && "is-asking", active && "is-active", menuOpen && "has-open-menu")}
      role="listitem"
      aria-posinset={position}
      aria-setsize={setSize}
      data-sidebar-motion-id={`watcher:${conversation.id}`}
      data-watcher-status={link?.status}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest("input")) return;
        event.preventDefault();
        openMenuAt({ x: event.clientX, y: event.clientY });
      }}
    >
      {renameForm ?? (
        <button
          type="button"
          ref={(node) => actions.setMenuTrigger(conversation.id, node)}
          className="activity-thread-select watcher-work-row"
          data-sidebar-nav
          data-work-focus-id={`watcher:${conversation.id}`}
          aria-current={active ? "page" : undefined}
          aria-label={[`${name}, watching ${parentTitle}`, unseen, statusLabel, state, waitingOn].filter(Boolean).join(", ")}
          aria-description="Right-click or press Shift+F10 for thread actions."
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `conversation-actions-${conversation.id}` : undefined}
          onPointerDown={draggable
            ? (event) => startChatDrag(event, { conversationId: conversation.id, title: conversation.title }, actions.closePreview)
            : undefined}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            event.stopPropagation();
            const bounds = event.currentTarget.getBoundingClientRect();
            openMenuAt({ x: bounds.right, y: bounds.top });
          }}
          onClick={(event) => actions.activate(conversation, event)}
        >
          <span className="watcher-work-row-line">
            <span className="watcher-work-row-branch" aria-hidden="true" />
            {calls && (
              <span className="activity-thread-dot" aria-hidden="true">
                <WorkStatusDot conversationId={conversation.id} kind={workSignal(model)} />
              </span>
            )}
            <span className="activity-thread-provider" aria-hidden="true">
              <ProviderBrandIcon providerId={conversation.providerId} decorative size={12} />
            </span>
            <span className="watcher-work-row-title">{name}</span>
            {unseen && <span className="watcher-work-row-new">{unseen}</span>}
            {state && <span className="watcher-work-row-state">{state}</span>}
          </span>
          {(asks || alert) && (
            <span className="activity-thread-context">
              <span className="activity-thread-context-text" data-waiting-on="">{waitingOn ?? statusLabel}</span>
            </span>
          )}
        </button>
      )}
      {menu}
    </div>
  );
});
