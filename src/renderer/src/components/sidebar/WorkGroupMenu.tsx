import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, Clock, History, Pencil, Pin, RotateCcw, SquarePen, Ungroup } from "lucide-react";
import type { Conversation, Project, WorkspaceRun } from "@shared/contracts";

import { canOrganizeThread, threadSnoozePresets } from "../../../../shared/thread-organization";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import type { SidebarGroupBlock } from "../../utils/sidebarGroups";
import { ThreadSubmenu } from "./ThreadSubmenu";
import "./thread-actions.css";

type DismissReason = "selection" | "context-change";

export interface WorkGroupMenuActions {
  newChat: (project: Project) => void;
  pin: (members: readonly Conversation[], pinned: boolean) => void;
  settle: (members: readonly Conversation[]) => void;
  reopen: (members: readonly Conversation[]) => void;
  snooze: (members: readonly Conversation[], until: string | null) => void;
  startRename: () => void;
  ungroup: () => void;
}

export function WorkGroupMenu({
  anchor,
  block,
  projects,
  runs,
  now,
  canCreate,
  actions,
  onDismiss,
  onSetPopover,
}: {
  anchor: { x: number; y: number } | undefined;
  block: SidebarGroupBlock;
  projects: readonly Project[];
  runs: readonly WorkspaceRun[];
  now: number;
  canCreate: boolean;
  actions: WorkGroupMenuActions;
  onDismiss: (reason: DismissReason) => void;
  onSetPopover: (node: HTMLDivElement | null) => void;
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState<"new-chat" | "snooze" | null>(null);
  const [presets] = useState(() => threadSnoozePresets(new Date()));
  const setMenuRef = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
    onSetPopover(node);
  }, [onSetPopover]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const position = (): void => {
      const x = anchor?.x ?? 8;
      const y = anchor?.y ?? 8;
      menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    };
    position();
    window.addEventListener("resize", position);
    menu.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
    return () => window.removeEventListener("resize", position);
  }, [anchor]);

  useEffect(() => {
    const dismissAfterFocusLeaves = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof Node && !menuRef.current?.contains(target)) onDismiss("context-change");
    };
    document.addEventListener("focusin", dismissAfterFocusLeaves);
    return () => document.removeEventListener("focusin", dismissAfterFocusLeaves);
  }, [onDismiss]);

  const members = block.members.map(({ conversation }) => conversation);
  const organizable = members.filter((conversation) => canOrganizeThread(conversation, runs));
  const allSettled = members.every(({ settledAt }) => settledAt !== null);
  const settleable = organizable.filter(({ settledAt }) => settledAt === null);
  const allPinned = members.every(({ pinnedAt }) => Boolean(pinnedAt));
  const snoozed = members.filter(({ snoozedUntil }) => snoozedUntil && Date.parse(snoozedUntil) > now);
  const select = (run: () => void, restoreFocus = true) => (): void => {
    onDismiss(restoreFocus ? "selection" : "context-change");
    run();
  };
  const toggleSubmenu = (name: "new-chat" | "snooze") => (open: boolean): void => {
    setSubmenu((current) => (open ? name : current === name ? null : current));
  };

  return createPortal(
    <div
      ref={setMenuRef}
      className="conversation-menu thread-actions-popover"
      role="menu"
      aria-label={`Group actions for ${block.group.name}`}
      data-work-focus-owner={`group:${block.key}`}
      onKeyDown={(event) => navigateMenuItems(event, ":scope > button:not(:disabled), :scope > .thread-submenu-owner > button:not(:disabled)")}
    >
      {projects.length === 1 && (
        <button type="button" role="menuitem" tabIndex={-1} disabled={!canCreate} onClick={select(() => actions.newChat(projects[0]!), false)}>
          <SquarePen size={14} />New chat in group
        </button>
      )}
      {projects.length > 1 && (
        <ThreadSubmenu label="New chat in group" icon={<SquarePen size={14} />} disabled={!canCreate}
          open={submenu === "new-chat"} onOpenChange={toggleSubmenu("new-chat")}>
          {projects.map((project) => (
            <button type="button" role="menuitem" tabIndex={-1} key={project.id} onClick={select(() => actions.newChat(project), false)}>
              {project.name}
            </button>
          ))}
        </ThreadSubmenu>
      )}
      {projects.length > 0 && <div role="separator" />}
      <button type="button" role="menuitem" tabIndex={-1} onClick={select(() => actions.pin(members, !allPinned))}>
        <Pin size={14} />{allPinned ? "Unpin group" : "Pin group"}
      </button>
      {allSettled ? (
        <button type="button" role="menuitem" tabIndex={-1} onClick={select(() => actions.reopen(members))}>
          <RotateCcw size={14} />Reopen group
        </button>
      ) : (
        <button type="button" role="menuitem" tabIndex={-1} disabled={settleable.length === 0} onClick={select(() => actions.settle(settleable))}>
          <CircleCheck size={14} />Settle group
        </button>
      )}
      <ThreadSubmenu label="Snooze group" icon={<Clock size={14} />} disabled={organizable.length === 0}
        open={submenu === "snooze"} onOpenChange={toggleSubmenu("snooze")}>
        {snoozed.length > 0 && (
          <button type="button" role="menuitem" tabIndex={-1} onClick={select(() => actions.snooze(snoozed, null))}>
            <History size={14} />Unsnooze
          </button>
        )}
        {presets.map((preset) => (
          <button type="button" role="menuitem" tabIndex={-1} key={preset.id} onClick={select(() => {
            const current = threadSnoozePresets(new Date()).find(({ id }) => id === preset.id);
            if (current) actions.snooze(organizable, current.until);
          })}>
            {preset.label}
          </button>
        ))}
      </ThreadSubmenu>
      <div role="separator" />
      <button type="button" role="menuitem" tabIndex={-1} onClick={select(actions.startRename, false)}>
        <Pencil size={14} />Rename group
      </button>
      <button type="button" role="menuitem" tabIndex={-1} onClick={select(actions.ungroup)}>
        <Ungroup size={14} />Ungroup chats
      </button>
    </div>,
    document.body,
  );
}
