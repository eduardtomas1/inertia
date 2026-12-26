import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Conversation } from "@shared/contracts";

import type { SidebarProps } from "./SidebarProps";
import { SIDEBAR_UNDO_TIMEOUT_MS, SidebarUndoNotice, useSidebarUndo } from "./SidebarUndoNotice";
import { workConversationIdentities } from "./useWorkFocusRetention";

export interface SidebarOrganize {
  settle: (conversation: Conversation) => void;
  reopen: (conversation: Conversation) => void;
  snooze: (conversation: Conversation, until: string | null) => void;
  archive: (conversation: Conversation) => void;
  notice: ReactNode;
}

export function useSidebarOrganize({
  handlers,
  armed,
  scope,
  conversations,
  renderedConversationIds,
  focusIdentity,
}: {
  handlers: Pick<
    SidebarProps,
    | "onSettleConversation"
    | "onRestoreConversation"
    | "onSnoozeConversation"
    | "onArchiveConversation"
    | "onUnarchiveConversation"
  >;
  armed: boolean;
  scope: string;
  conversations: readonly Conversation[];
  renderedConversationIds: ReadonlySet<string>;
  focusIdentity: (identity: string) => boolean;
}): SidebarOrganize {
  const undo = useSidebarUndo({
    settle: handlers.onSettleConversation,
    reopen: handlers.onRestoreConversation,
    snooze: handlers.onSnoozeConversation,
    unarchive: handlers.onUnarchiveConversation,
  }, { armed, scope, conversations });
  const refocusRef = useRef<string | null>(null);
  const undoFromNotice = (): void => {
    const conversationId = undo.action?.conversation.id ?? null;
    refocusRef.current = conversationId;
    undo.undo();
    window.setTimeout(() => {
      if (refocusRef.current === conversationId) refocusRef.current = null;
    }, SIDEBAR_UNDO_TIMEOUT_MS);
  };
  useLayoutEffect(() => {
    const conversationId = refocusRef.current;
    if (!conversationId || undo.action) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest(".sidebar-undo-notice")) {
      refocusRef.current = null;
      return;
    }
    if (workConversationIdentities(conversationId).some(focusIdentity)) refocusRef.current = null;
  }, [focusIdentity, renderedConversationIds, undo.action]);
  return {
    settle: (conversation) => {
      handlers.onSettleConversation(conversation);
      undo.record({ kind: "settle", conversation });
    },
    reopen: (conversation) => {
      handlers.onRestoreConversation(conversation);
      undo.record({ kind: "reopen", conversation });
    },
    snooze: (conversation, until) => {
      handlers.onSnoozeConversation(conversation, until);
      if (until) {
        undo.record({
          kind: "snooze",
          conversation,
          until,
          previousSnoozedUntil: conversation.snoozedUntil ?? null,
        });
      }
    },
    archive: (conversation) => {
      handlers.onArchiveConversation(conversation);
      undo.record({ kind: "archive", conversation });
    },
    notice: <SidebarUndoNotice action={undo.action} onUndo={undoFromNotice} onHold={undo.hold} />,
  };
}
