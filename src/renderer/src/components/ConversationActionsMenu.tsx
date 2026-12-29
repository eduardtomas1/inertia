import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CircleCheck,
  Clock,
  Columns2,
  Copy,
  Eye,
  FolderOpen,
  Group,
  Hash,
  History,
  Mail,
  Pencil,
  PictureInPicture2,
  Pin,
  RefreshCw,
  Settings,
  Trash2,
  Undo2,
  Ungroup,
  X,
} from "lucide-react";
import type { Conversation, WorkspaceRun } from "@shared/contracts";
import { workspaceRunAttentionView } from "../../../shared/attention";
import { useConversationGroupMenu } from "./sidebar/conversationGroupMenu";
import type { SidebarThreadView } from "../utils/sidebarModel";
import { navigateMenuItems } from "../utils/menuKeyboard";
import { canOrganizeThread, threadSnoozePresets } from "../../../shared/thread-organization";
import { ThreadSubmenu } from "./sidebar/ThreadSubmenu";
import { HintButton } from "./HintButton";
import { useWatcherSurface } from "./watcher/watcherContext";
import { watcherEntryFor } from "./watcher/watcherAvailability";
import { prefetchWatcherAttachDialog } from "./watcher/watcherLoaders";
import { requestStartRollback, useStartRollbackOffered } from "./orchestration/history-session";
import "./sidebar/thread-actions.css";

type DismissReason = "selection" | "context-change";

interface ConversationMenuItemProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "onClick" | "role" | "tabIndex" | "type" | "title"
> {
  children: ReactNode;
  hint?: string | undefined;
  onActivate: () => void;
  onDismiss: (reason: DismissReason) => void;
  restoreFocus?: boolean;
}

function ConversationMenuItem({
  children,
  onActivate,
  onDismiss,
  restoreFocus = true,
  hint,
  disabled,
  ...props
}: ConversationMenuItemProps): React.JSX.Element {
  const explained = Boolean(disabled && hint);
  return (
    <HintButton
      {...props}
      hint={hint}
      role="menuitem"
      tabIndex={-1}
      disabled={disabled && !explained}
      aria-disabled={explained || undefined}
      onClick={() => {
        if (disabled) return;
        onDismiss(restoreFocus ? "selection" : "context-change");
        onActivate();
      }}
    >
      {children}
    </HintButton>
  );
}

interface ConversationActionsMenuProps {
  anchor?: { x: number; y: number };
  initialSubmenu?: "snooze";
  groupSiblings?: readonly Pick<Conversation, "id">[];
  projectPath?: string;
  onMarkUnread?: () => void;
  onRegenerateTitle?: () => void;
  onProjectSettings?: () => void;
  activeConversationId: string | null;
  activity: boolean;
  conversation: Conversation;
  detachedChatLimitReached?: boolean;
  isDetached?: boolean;
  runs: readonly WorkspaceRun[];
  splitConversationIds: ReadonlySet<string>;
  splitViewFull?: boolean;
  thread: SidebarThreadView;
  onAcknowledgeRun: (run: WorkspaceRun) => void;
  onArchiveConversation?: (conversation: Conversation) => void;
  onCloseConversationSplit: (conversation: Conversation) => void;
  onDeleteConversation?: (conversation: Conversation) => void;
  onDismiss: (reason: DismissReason) => void;
  onDismissPullRequestAlert?: (conversation: Conversation) => void;
  onDismissRun: (run: WorkspaceRun) => void;
  onOpenConversationInSplit?: (conversation: Conversation) => void;
  onOpenConversationInWindow?: (conversation: Conversation) => void;
  onPinConversation: (conversation: Conversation, pinned: boolean) => void;
  onRestoreConversation: (conversation: Conversation) => void;
  onSetPopover: (node: HTMLDivElement | null) => void;
  onSettleConversation: (conversation: Conversation) => void;
  onSnoozeConversation: (conversation: Conversation, until: string | null) => void;
  onStartRename: () => void;
}

export function ConversationActionsMenu({
  anchor,
  initialSubmenu,
  groupSiblings,
  projectPath,
  onMarkUnread,
  onRegenerateTitle,
  onProjectSettings,
  activeConversationId,
  activity,
  conversation,
  detachedChatLimitReached = false,
  isDetached = false,
  runs,
  splitConversationIds,
  splitViewFull = false,
  thread,
  onAcknowledgeRun,
  onArchiveConversation,
  onCloseConversationSplit,
  onDeleteConversation,
  onDismiss,
  onDismissPullRequestAlert,
  onDismissRun,
  onOpenConversationInSplit,
  onOpenConversationInWindow,
  onPinConversation,
  onRestoreConversation,
  onSetPopover,
  onSettleConversation,
  onSnoozeConversation,
  onStartRename,
}: ConversationActionsMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [submenu, setSubmenu] = useState<"snooze" | "copy" | "group" | null>(initialSubmenu ?? null);
  const [presets] = useState(() => threadSnoozePresets(new Date()));
  const groupMenu = useConversationGroupMenu(conversation, runs, groupSiblings);
  const setMenuRef = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
    onSetPopover(node);
  }, [onSetPopover]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const position = (): void => {
      if (!menu) return;
      const trigger = document.querySelector<HTMLElement>(`[aria-controls="conversation-actions-${conversation.id}"]`);
      const bounds = trigger?.getBoundingClientRect();
      const x = anchor?.x ?? bounds?.right ?? 8;
      const y = anchor?.y ?? bounds?.bottom ?? 8;
      menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    };
    position();
    window.addEventListener("resize", position);
    const firstItem = '[role="menuitem"]:not([disabled])';
    const submenuItem = initialSubmenu
      ? menuRef.current?.querySelector<HTMLButtonElement>(`.thread-submenu ${firstItem}`)
      : null;
    (submenuItem ?? menuRef.current?.querySelector<HTMLButtonElement>(firstItem))
      ?.focus({ preventScroll: true });
    return () => window.removeEventListener("resize", position);
  }, [anchor, conversation.id, initialSubmenu]);

  useEffect(() => {
    const dismissAfterFocusLeaves = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof Node && !menuRef.current?.contains(target)) {
        onDismiss("context-change");
      }
    };
    document.addEventListener("focusin", dismissAfterFocusLeaves);
    return () => document.removeEventListener("focusin", dismissAfterFocusLeaves);
  }, [onDismiss]);

  const activeRun = thread.run;
  const runAttention = activeRun ? workspaceRunAttentionView(activeRun) : null;
  const canAcknowledgeRun = runAttention?.needsAttention && runAttention.canAcknowledge;
  const prAlert = conversation.pullRequestFollow?.alertId ? conversation.pullRequestFollow : null;
  const hasActiveWork = runs.some((run) => (
    run.conversationId === conversation.id
    && (run.status === "running" || run.status === "waiting")
  ));
  const canSettle = !hasActiveWork
    && conversation.status !== "running"
    && conversation.status !== "needs-input";
  const canOpenInSplit = Boolean(
    !isDetached
    && !splitViewFull
    && activeConversationId
    && activeConversationId !== conversation.id,
  );
  const itemProps = { onDismiss };
  const canRollBackToStart = useStartRollbackOffered(conversation.id) && !hasActiveWork;
  const watcherSurface = useWatcherSurface();
  const watcherEntry = watcherSurface?.openAttachDialog
    ? watcherEntryFor(watcherSurface, conversation)
    : null;
  const placementGroupVisible = Boolean(
    onOpenConversationInWindow
    || onOpenConversationInSplit
    || splitConversationIds.has(conversation.id)
    || (watcherEntry && watcherSurface)
    || canAcknowledgeRun
    || (activity && activeRun && runAttention?.canDismiss),
  );
  const conversationTrigger = (): HTMLElement | null => document.querySelector<HTMLElement>(
    `[aria-controls="conversation-actions-${conversation.id}"]`,
  );
  const copy = async (text: string): Promise<void> => {
    try {
      if (!await window.inertia.copyText(text)) throw new Error("Clipboard unavailable");
      onDismiss("selection");
    } catch { setCopyError("Could not copy. Please try again."); }
  };

  return createPortal(
    <div
      ref={setMenuRef}
      id={`conversation-actions-${conversation.id}`}
      className="conversation-menu thread-actions-popover"
      role="menu"
      aria-label={`Thread actions for ${conversation.title}`}
      data-work-focus-owner={activity
        ? `thread-actions:${conversation.id}`
        : undefined}
      onKeyDown={(event) => navigateMenuItems(event, ':scope > button:not(:disabled), :scope > .thread-submenu-owner > button:not(:disabled)')}
    >
      <ConversationMenuItem
        {...itemProps}
        onActivate={() => onPinConversation(conversation, !conversation.pinnedAt)}
      >
        <Pin size={14} />{conversation.pinnedAt ? "Unpin thread" : "Pin thread"}
      </ConversationMenuItem>
      <ConversationMenuItem
        {...itemProps}
        disabled={!canSettle}
        hint={canSettle && prAlert ? "Changing the thread’s settled state keeps the pull request alert in Needs you." : undefined}
        onActivate={() => conversation.settledAt ? onRestoreConversation(conversation) : onSettleConversation(conversation)}
      >
        <CircleCheck size={14} />{conversation.settledAt ? "Reopen thread" : "Settle thread"}
      </ConversationMenuItem>
      {prAlert && onDismissPullRequestAlert && (
        <ConversationMenuItem {...itemProps} onActivate={() => onDismissPullRequestAlert(conversation)}>
          <X size={14} />Dismiss PR #{prAlert.number} alert
        </ConversationMenuItem>
      )}
      <ThreadSubmenu label="Snooze" icon={<Clock size={14} />} disabled={!canOrganizeThread(conversation, runs)}
        open={submenu === "snooze"} onOpenChange={(open) => setSubmenu((current) => open ? "snooze" : current === "snooze" ? null : current)}>
        {conversation.snoozedUntil && <ConversationMenuItem {...itemProps} onActivate={() => onSnoozeConversation(conversation, null)}><History size={14} />Unsnooze</ConversationMenuItem>}
        {presets.map((preset) => <ConversationMenuItem {...itemProps} key={preset.id} onActivate={() => {
          const current = threadSnoozePresets(new Date()).find(({ id }) => id === preset.id);
          if (current) onSnoozeConversation(conversation, current.until);
        }}>{preset.label}</ConversationMenuItem>)}
      </ThreadSubmenu>
      {groupMenu && (
        <ThreadSubmenu label={conversation.group ? "Move to group" : "Add to group"} icon={<Group size={14} />}
          open={submenu === "group"} onOpenChange={(open) => setSubmenu((current) => open ? "group" : current === "group" ? null : current)}>
          {groupMenu.groups.map((group) => (
            <ConversationMenuItem {...itemProps} key={group.id} onActivate={() => groupMenu.onJoin(group)}>
              <span className="thread-menu-group-name">{group.name}</span>
              {group.snoozed && <span className="thread-menu-group-state">Snoozed</span>}
            </ConversationMenuItem>
          ))}
          {groupMenu.groups.length > 0 && <div role="separator" />}
          <ConversationMenuItem {...itemProps} restoreFocus={false} onActivate={groupMenu.onNew}>New group</ConversationMenuItem>
        </ThreadSubmenu>
      )}
      {groupMenu && conversation.group && (
        <>
          <ConversationMenuItem {...itemProps} disabled={!groupMenu.onMoveUp} onActivate={() => groupMenu.onMoveUp?.()}><ArrowUp size={14} />Move up in group</ConversationMenuItem>
          <ConversationMenuItem {...itemProps} disabled={!groupMenu.onMoveDown} onActivate={() => groupMenu.onMoveDown?.()}><ArrowDown size={14} />Move down in group</ConversationMenuItem>
          <ConversationMenuItem {...itemProps} onActivate={groupMenu.onLeave}><Ungroup size={14} />Remove from group</ConversationMenuItem>
        </>
      )}
      <div role="separator" />
      <ConversationMenuItem {...itemProps} restoreFocus={false} onActivate={onStartRename}><Pencil size={14} />Rename thread</ConversationMenuItem>
      {onRegenerateTitle && <ConversationMenuItem {...itemProps} disabled={!canSettle} hint={canSettle ? "Use the latest user message as the title. Runs locally without an AI request." : "Available after the current turn finishes."} onActivate={onRegenerateTitle}><RefreshCw size={14} />Regenerate title</ConversationMenuItem>}
      {onMarkUnread && <ConversationMenuItem {...itemProps} onActivate={onMarkUnread}><Mail size={14} />Mark unread</ConversationMenuItem>}
      {canRollBackToStart && <ConversationMenuItem {...itemProps} restoreFocus={false}
        onActivate={() => requestStartRollback(conversation.id, conversationTrigger())}><Undo2 size={14} />Roll back to chat start…</ConversationMenuItem>}
      <div role="separator" />
      <ThreadSubmenu label="Copy" icon={<Copy size={14} />} open={submenu === "copy"}
        onOpenChange={(open) => setSubmenu((current) => open ? "copy" : current === "copy" ? null : current)}>
        <button type="button" role="menuitem" tabIndex={-1} disabled={!conversation.worktreePath && !projectPath} onClick={() => void copy(conversation.worktreePath ?? projectPath ?? "")}><FolderOpen size={14} />Path</button>
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => void copy(conversation.id)}><Hash size={14} />Thread ID</button>
      </ThreadSubmenu>
      {copyError && <p className="thread-menu-error" role="alert">{copyError}</p>}
      {onProjectSettings && <ConversationMenuItem {...itemProps} restoreFocus={false} onActivate={onProjectSettings}><Settings size={14} />Project settings</ConversationMenuItem>}
      {placementGroupVisible && <div role="separator" />}
      {onOpenConversationInWindow && (
        <ConversationMenuItem
          {...itemProps}
          disabled={!isDetached && detachedChatLimitReached}
          hint={!isDetached && detachedChatLimitReached
            ? "Close a chat window before opening another."
            : undefined}
          onActivate={() => onOpenConversationInWindow(conversation)}
        >
          <PictureInPicture2 size={14} />
          {isDetached ? "Focus chat window" : "Open chat in new window"}
        </ConversationMenuItem>
      )}
      {splitConversationIds.has(conversation.id) ? (
        <ConversationMenuItem
          {...itemProps}
          onActivate={() => onCloseConversationSplit(conversation)}
        >
          <Columns2 size={14} />Remove from split view
        </ConversationMenuItem>
      ) : onOpenConversationInSplit && (
        <ConversationMenuItem
          {...itemProps}
          disabled={!canOpenInSplit}
          hint={canOpenInSplit
            ? undefined
            : isDetached
              ? "This chat is already open in its own window."
              : splitViewFull
                ? "Split view already shows four chats."
                : "Choose another chat first."}
          onActivate={() => onOpenConversationInSplit(conversation)}
        >
          <Columns2 size={14} />Add this chat to split view
        </ConversationMenuItem>
      )}
      {watcherEntry && watcherSurface && (
        <ConversationMenuItem
          {...itemProps}
          disabled={watcherEntry.kind === "unavailable"}
          hint={watcherEntry.kind === "unavailable" ? watcherEntry.reason : undefined}
          restoreFocus={false}
          onFocus={watcherEntry.kind === "attach" ? prefetchWatcherAttachDialog : undefined}
          onPointerEnter={watcherEntry.kind === "attach" ? prefetchWatcherAttachDialog : undefined}
          onActivate={() => {
            if (watcherEntry.kind === "show") watcherSurface.showWatcher(conversation.id);
            else watcherSurface.openAttachDialog?.(conversation.id, conversationTrigger());
          }}
        >
          <Eye size={14} />{watcherEntry.kind === "show" || (watcherEntry.kind === "unavailable" && watcherEntry.link) ? "Open watcher" : "Add a watcher…"}
        </ConversationMenuItem>
      )}
      {activeRun && canAcknowledgeRun && (
        <ConversationMenuItem
          {...itemProps}
          onActivate={() => onAcknowledgeRun(activeRun)}
        >
          <CircleCheck size={14} />Acknowledge
        </ConversationMenuItem>
      )}
      {activity && activeRun && runAttention?.canDismiss && (
        <ConversationMenuItem
          {...itemProps}
          onActivate={() => onDismissRun(activeRun)}
        >
          <X size={14} />Dismiss from Work
        </ConversationMenuItem>
      )}
      {(onArchiveConversation || onDeleteConversation) && <div role="separator" />}
      {onArchiveConversation && (
        <ConversationMenuItem
          {...itemProps}
          disabled={!canSettle || isDetached}
          hint={isDetached
            ? "Return this chat to the main window before archiving it."
            : undefined}
          onActivate={() => onArchiveConversation(conversation)}
        >
          <Archive size={14} />Archive thread
        </ConversationMenuItem>
      )}
      {onDeleteConversation && (
        <ConversationMenuItem
          {...itemProps}
          className="is-danger"
          disabled={!canSettle || isDetached}
          hint={isDetached
            ? "Return this chat to the main window before deleting it."
            : undefined}
          onActivate={() => onDeleteConversation(conversation)}
        >
          <Trash2 size={14} />Delete
        </ConversationMenuItem>
      )}
    </div>, document.body,
  );
}
