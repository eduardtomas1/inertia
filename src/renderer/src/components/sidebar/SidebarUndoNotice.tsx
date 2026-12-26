import { useCallback, useEffect, useRef, useState } from "react";
import type { Conversation } from "@shared/contracts";

import { modalIsOpen } from "../../utils/modalIsOpen";
import { sameInstant, stillAhead } from "../../utils/snoozeTimes";
import { useSidebarGroupActions, type GroupChatState, type SidebarGroupUndo } from "./SidebarGroupActions";
import "./sidebar-undo-notice.css";

export const SIDEBAR_UNDO_TIMEOUT_MS = 6_000;

type SidebarChatUndoAction =
  | { kind: "settle" | "reopen" | "archive"; conversation: Conversation }
  | { kind: "snooze"; conversation: Conversation; until: string; previousSnoozedUntil: string | null };

export type SidebarUndoAction =
  | SidebarChatUndoAction
  | ({ kind: "group" } & SidebarGroupUndo);

export interface SidebarUndoOptions {
  armed: boolean;
  scope: string;
  conversations: readonly GroupChatState[];
}

export interface SidebarUndoHandlers {
  restoreSettled: (conversation: Conversation) => void;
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
  return action.kind === "group" ? action.label : NOTICE_LABELS[action.kind];
}

function undoLabel(action: SidebarUndoAction): string {
  const label = noticeLabel(action);
  return `Undo ${label.charAt(0).toLocaleLowerCase()}${label.slice(1)} ${noticeSubject(action)}`.trimEnd();
}

function noticeSubject(action: SidebarUndoAction): string {
  return action.kind === "group" ? action.subject : action.conversation.title;
}

function undoShortcutLabel(): string {
  return typeof navigator !== "undefined" && navigator.platform.includes("Mac") ? "⌘Z" : "Ctrl+Z";
}

export function sidebarUndoActionHolds(action: SidebarChatUndoAction, conversation: GroupChatState | undefined): boolean {
  if (action.kind === "archive") return !conversation || conversation.archivedAt !== null;
  if (!conversation || conversation.archivedAt !== null) return false;
  if (action.kind === "snooze") return sameInstant(conversation.snoozedUntil, action.until);
  return action.kind === "settle" ? conversation.settledAt !== null : conversation.settledAt === null;
}

function undoActionHolds(action: SidebarUndoAction, conversations: readonly GroupChatState[]): boolean {
  return action.kind === "group"
    ? action.holds(conversations)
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
    appliedRef.current = undoActionHolds(next, conversationsRef.current);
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
    if (current.kind === "group") current.revert();
    else if (current.kind === "settle" || current.kind === "reopen") target.restoreSettled(conversation);
    else if (current.kind === "archive") target.unarchive?.(conversation);
    else if (current.kind === "snooze") target.snooze(conversation, stillAhead(current.previousSnoozedUntil));
  }, [clear]);
  useEffect(() => groupActions?.subscribe((event) => {
    if (event.kind === "changed") record({ kind: "group", ...event.undo });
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
            aria-label={undoLabel(action)}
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
