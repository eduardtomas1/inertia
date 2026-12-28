import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AppSnapshot, Conversation, Project } from "@shared/contracts";

import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { failedFloatingMenu } from "../surfaceFailure";
import { sidebarThreadView, type SidebarThreadView } from "../../utils/sidebarModel";
import type { SidebarProps } from "./SidebarProps";
import { loadThreadActions } from "./threadActionLoader";
import type { SidebarOrganize } from "./useSidebarOrganize";
import { workConversationIdentities } from "./useWorkFocusRetention";

type MenuAnchor = { x: number; y: number };

export function useConversationRowActions({
  snapshot,
  handlers,
  organize,
  conversationMenu,
  toggleMenu,
  dismissMenu,
  setMenuPopover,
  ownThreadViewsById,
  projectById,
  detachedConversationIds,
  listedConversationIds,
  renderedConversationIds,
  focusIdentity,
}: {
  snapshot: AppSnapshot | null;
  handlers: Pick<
    SidebarProps,
    | "detachedChatLimitReached"
    | "splitConversationIds"
    | "splitViewFull"
    | "onAcknowledgeRun"
    | "onCloseConversationSplit"
    | "onDeleteConversation"
    | "onDismissPullRequestAlert"
    | "onDismissRun"
    | "onMarkConversationUnread"
    | "onOpenConversationInSplit"
    | "onOpenConversationInWindow"
    | "onOpenProjectSettings"
    | "onPinConversation"
    | "onRegenerateConversationTitle"
    | "onRenameConversation"
  >;
  organize: SidebarOrganize;
  conversationMenu: string | null;
  toggleMenu: (menu: string) => void;
  dismissMenu: (reason: "selection" | "context-change") => void;
  setMenuPopover: (menu: string, node: HTMLDivElement | null) => void;
  ownThreadViewsById: ReadonlyMap<string, SidebarThreadView>;
  projectById: ReadonlyMap<string, Project>;
  detachedConversationIds: ReadonlySet<string>;
  listedConversationIds: ReadonlySet<string>;
  renderedConversationIds: ReadonlySet<string>;
  focusIdentity: (identity: string) => boolean;
}): {
  renaming: string | null;
  menuAnchor: MenuAnchor | undefined;
  setMenuAnchor: (anchor: MenuAnchor) => void;
  openMenu: (conversation: Conversation, anchor: MenuAnchor, submenu?: "snooze") => void;
  renameForm: (conversation: Conversation) => ReactNode;
  actionsMenu: (
    conversation: Conversation,
    groupSiblings: readonly Pick<Conversation, "id">[] | undefined,
  ) => ReactNode;
} {
  const ConversationActionsMenu = useLoadedSurface(loadThreadActions, conversationMenu !== null, failedFloatingMenu("The chat menu"));
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | undefined>();
  const [initialSubmenu, setInitialSubmenu] = useState<"snooze" | undefined>();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameOriginalRef = useRef("");
  const renameFocusRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const shown = (conversationId: string): boolean => listedConversationIds.has(conversationId)
      && renderedConversationIds.has(conversationId);
    if (conversationMenu && !shown(conversationMenu)) dismissMenu("context-change");
    if (renaming && !shown(renaming)) {
      setRenaming(null);
      setRenameDraft("");
    }
  }, [conversationMenu, dismissMenu, listedConversationIds, renaming, renderedConversationIds]);
  useLayoutEffect(() => {
    const conversationId = renameFocusRef.current;
    if (renaming || !conversationId) return;
    renameFocusRef.current = null;
    workConversationIdentities(conversationId).some(focusIdentity);
  }, [focusIdentity, renaming]);

  const endRename = (conversation: Conversation, save: boolean, refocus: boolean): void => {
    const title = renameDraft.trim();
    if (save && title && title !== renameOriginalRef.current) handlers.onRenameConversation(conversation, title);
    if (refocus) renameFocusRef.current = conversation.id;
    setRenaming(null);
  };

  return {
    renaming,
    menuAnchor,
    setMenuAnchor,
    openMenu: (conversation, anchor, submenu) => {
      setMenuAnchor(anchor);
      setInitialSubmenu(submenu);
      if (conversationMenu !== conversation.id) toggleMenu(conversation.id);
    },
    renameForm: (conversation) => (
      <form
        className="conversation-rename"
        onSubmit={(event) => {
          event.preventDefault();
          endRename(conversation, true, true);
        }}
      >
        <input
          value={renameDraft}
          maxLength={120}
          autoFocus
          data-work-focus-id={`thread:${conversation.id}`}
          aria-label={`Rename ${conversation.title}`}
          onChange={(event) => setRenameDraft(event.target.value)}
          onBlur={(event) => {
            if (!document.hasFocus() || document.activeElement === event.currentTarget) return;
            endRename(conversation, true, false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            endRename(conversation, false, true);
          }}
        />
      </form>
    ),
    actionsMenu: (conversation, groupSiblings) => {
      if (!ConversationActionsMenu) return null;
      const project = projectById.get(conversation.projectId);
      const { onMarkConversationUnread, onOpenProjectSettings, onRegenerateConversationTitle } = handlers;
      return (
        <ConversationActionsMenu
          anchor={menuAnchor}
          groupSiblings={groupSiblings}
          initialSubmenu={initialSubmenu}
          projectPath={project?.path}
          onMarkUnread={onMarkConversationUnread ? () => onMarkConversationUnread(conversation) : undefined}
          onRegenerateTitle={onRegenerateConversationTitle ? () => onRegenerateConversationTitle(conversation) : undefined}
          onProjectSettings={onOpenProjectSettings && project && project.workspaceKind !== "scratch" ? () => onOpenProjectSettings(project) : undefined}
          activeConversationId={snapshot?.activeConversationId ?? null}
          activity
          conversation={conversation}
          detachedChatLimitReached={handlers.detachedChatLimitReached ?? false}
          isDetached={detachedConversationIds.has(conversation.id)}
          runs={snapshot?.runs ?? []}
          splitConversationIds={handlers.splitConversationIds}
          splitViewFull={handlers.splitViewFull}
          thread={ownThreadViewsById.get(conversation.id)
            ?? sidebarThreadView(conversation, snapshot?.activeConversationId ?? null)}
          onAcknowledgeRun={handlers.onAcknowledgeRun}
          onArchiveConversation={organize.archive}
          onCloseConversationSplit={handlers.onCloseConversationSplit}
          onDeleteConversation={handlers.onDeleteConversation}
          onDismiss={dismissMenu}
          onDismissPullRequestAlert={handlers.onDismissPullRequestAlert}
          onDismissRun={handlers.onDismissRun}
          onOpenConversationInSplit={handlers.onOpenConversationInSplit}
          onOpenConversationInWindow={handlers.onOpenConversationInWindow}
          onPinConversation={handlers.onPinConversation}
          onRestoreConversation={organize.reopen}
          onSetPopover={(node) => setMenuPopover(conversation.id, node)}
          onSettleConversation={organize.settle}
          onSnoozeConversation={organize.snooze}
          onStartRename={() => {
            renameOriginalRef.current = conversation.title;
            setRenameDraft(conversation.title);
            setRenaming(conversation.id);
          }}
        />
      );
    },
  };
}
