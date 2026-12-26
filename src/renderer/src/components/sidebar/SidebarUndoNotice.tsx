import { useCallback, useEffect, useRef, useState } from "react";
import type { Conversation } from "@shared/contracts";

import {
  conversationGroupChangeHolds,
  conversationGroupChangeLabel,
  conversationGroupChangeMembers,
  conversationGroupChangeSubject,
  type ConversationGroupChange,
} from "../../utils/conversationGroupChanges";
import { modalIsOpen } from "../../utils/modalIsOpen";
import { useSidebarGroupActions } from "./SidebarGroupActions";
import "./sidebar-undo-notice.css";

export const SIDEBAR_UNDO_TIMEOUT_MS = 6_000;

type SidebarChatUndoAction =
  | { kind: "settle" | "reopen" | "archive"; conversation: Conversation }
  | { kind: "snooze"; conversation: Conversation; until: string; previousSnoozedUntil: string | null };

export type SidebarUndoAction =
  | SidebarChatUndoAction
  | { kind: "group"; conversation: Conversation; change: ConversationGroupChange };

type UndoConversationState = Pick<
  Conversation,
  "id" | "settledAt" | "archivedAt" | "snoozedUntil" | "pinnedAt" | "group"
>;

export interface SidebarUndoOptions {
  armed: boolean;
  scope: string;
  conversations: readonly UndoConversationState[];
}

export interface SidebarUndoHandlers {
  settle: (conversation: Conversation) => void;
  reopen: (conversation: Conversation) => void;
  snooze: (conversation: Conversation, until: string | null) => void;
  unarchive?: (conversation: Conversation) => void;
}

const NOTICE_LABELS: Record<SidebarChatUndoAction["kind"], string> = {
  settle: "Settled",
  reopen: "Reopened",
  snooze: "Snoozed",
  archive: "Archived",
};

function noticeLabel(action: SidebarUndoAction): string {
  return action.kind === "group" ? conversationGroupChangeLabel(action.change) : NOTICE_LABELS[action.kind];
}

function noticeSubject(action: SidebarUndoAction): string {
  return action.kind === "group" ? conversationGroupChangeSubject(action.change) : action.conversation.title;
}

function undoShortcutLabel(): string {
  return typeof navigator !== "undefined" && navigator.platform.includes("Mac") ? "⌘Z" : "Ctrl+Z";
}

function sameInstant(left: string | null | undefined, right: string | null): boolean {
  if (!left || !right) return !left && !right;
  return Date.parse(left) === Date.parse(right);
}

export function sidebarUndoActionHolds(action: SidebarChatUndoAction, conversation: UndoConversationState | undefined): boolean {
  if (action.kind === "archive") return !conversation || conversation.archivedAt !== null;
  if (!conversation || conversation.archivedAt !== null) return false;
  if (action.kind === "snooze") return sameInstant(conversation.snoozedUntil, action.until);
  return action.kind === "settle" ? conversation.settledAt !== null : conversation.settledAt === null;
}

function undoActionHolds(action: SidebarUndoAction, conversations: readonly UndoConversationState[]): boolean {
  return action.kind === "group"
    ? conversationGroupChangeHolds(action.change, conversations)
    : sidebarUndoActionHolds(action, conversations.find(({ id }) => id === action.conversation.id));
}

function editableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], .xterm"));
}

export function useSidebarUndo(handlers: SidebarUndoHandlers, { armed, scope, conversations }: SidebarUndoOptions): {
  action: SidebarUndoAction | null;
  record: (action: SidebarUndoAction) => void;
  undo: () => void;
  hold: (held: boolean) => void;
} {
  const [action, setAction] = useState<SidebarUndoAction | null>(null);
  const [held, setHeld] = useState(false);
  const actionRef = useRef<SidebarUndoAction | null>(null);
  const appliedRef = useRef(false);
  const handlersRef = useRef(handlers);
  const conversationsRef = useRef(conversations);
  const groupActions = useSidebarGroupActions();
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);
  const clear = useCallback(() => {
    actionRef.current = null;
    appliedRef.current = false;
    setAction(null);
    setHeld(false);
  }, []);
  const record = useCallback((next: SidebarUndoAction) => {
    if (next.kind === "archive" && !handlersRef.current.unarchive) return;
    actionRef.current = next;
    appliedRef.current = false;
    setAction(next);
  }, []);
  const undo = useCallback(() => {
    const current = actionRef.current;
    const applied = appliedRef.current;
    clear();
    if (!current) return;
    if (applied && !undoActionHolds(current, conversationsRef.current)) return;
    const { conversation } = current;
    const target = handlersRef.current;
    if (current.kind === "group") groupActions?.revert(current.change);
    else if (current.kind === "settle") target.reopen(conversation);
    else if (current.kind === "reopen") target.settle(conversation);
    else if (current.kind === "archive") target.unarchive?.(conversation);
    else if (current.kind === "snooze") {
      const previous = current.previousSnoozedUntil;
      target.snooze(conversation, previous && Date.parse(previous) > Date.now() ? previous : null);
    }
  }, [clear, groupActions]);
  useEffect(() => groupActions?.subscribe((event) => {
    const conversation = event.kind === "changed" ? conversationGroupChangeMembers(event.change)[0] : undefined;
    if (event.kind === "changed" && conversation) record({ kind: "group", conversation, change: event.change });
  }), [groupActions, record]);
  useEffect(() => {
    conversationsRef.current = conversations;
    const current = actionRef.current;
    if (!current) return;
    if (undoActionHolds(current, conversations)) appliedRef.current = true;
    else if (appliedRef.current) clear();
  }, [clear, conversations]);
  const scopeRef = useRef(scope);
  useEffect(() => {
    if (scopeRef.current === scope && armed) return;
    scopeRef.current = scope;
    if (actionRef.current) clear();
  }, [armed, clear, scope]);
  useEffect(() => {
    if (!action || !armed || held) return;
    const timer = window.setTimeout(clear, SIDEBAR_UNDO_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [action, armed, clear, held]);
  useEffect(() => {
    if (!action || !armed) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.shiftKey || event.key.toLowerCase() !== "z") return;
      if (!(event.metaKey || event.ctrlKey) || editableTarget(event.target)) return;
      const ownerDocument = event.target instanceof Node ? event.target.ownerDocument : document;
      if (ownerDocument && modalIsOpen(ownerDocument)) return;
      event.preventDefault();
      undo();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [action, armed, undo]);
  return { action, record, undo, hold: setHeld };
}

export function SidebarUndoNotice({ action, onUndo, onHold }: {
  action: SidebarUndoAction | null;
  onUndo: () => void;
  onHold?: (held: boolean) => void;
}): React.JSX.Element {
  const shortcut = undoShortcutLabel();
  const holding = useRef({ pointer: false, focus: false });
  const hold = (key: "pointer" | "focus", value: boolean): void => {
    holding.current[key] = value;
    onHold?.(holding.current.pointer || holding.current.focus);
  };
  return (
    <div
      className="sidebar-undo-notice"
      role="status"
      data-visible={action ? "true" : "false"}
      onPointerEnter={() => hold("pointer", true)}
      onPointerLeave={() => hold("pointer", false)}
      onFocus={() => hold("focus", true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hold("focus", false);
      }}
    >
      {action && (
        <>
          <span className="sidebar-undo-notice-label">{noticeLabel(action)}</span>
          <button
            type="button"
            className="sidebar-undo-notice-action"
            aria-label={`Undo ${noticeLabel(action).toLocaleLowerCase()} ${noticeSubject(action)}`}
            aria-keyshortcuts={shortcut === "⌘Z" ? "Meta+Z" : "Control+Z"}
            onClick={onUndo}
          >
            Undo <kbd>{shortcut}</kbd>
          </button>
        </>
      )}
    </div>
  );
}
