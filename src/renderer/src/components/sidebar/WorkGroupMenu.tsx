import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, Clock, History, Pencil, Pin, RotateCcw, SquarePen, Ungroup } from "lucide-react";
import type { Project } from "@shared/contracts";

import { threadSnoozePresets } from "../../../../shared/thread-organization";
import type { ConversationGroupPlan } from "../../utils/conversationGroupChanges";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import type { SidebarGroupBlock } from "../../utils/sidebarGroups";
import { ThreadSubmenu } from "./ThreadSubmenu";
import "./thread-actions.css";

type DismissReason = "selection" | "context-change";

export interface WorkGroupMenuActions {
  newChat: (project: Project) => void;
  pin: (pinned: boolean) => void;
  settle: () => void;
  reopen: () => void;
  snooze: (until: string | null) => void;
  startRename: () => void;
  ungroup: () => void;
}

export function groupScopeNote(total: number, listed: number): string | null {
  const elsewhere = total - listed;
  if (elsewhere <= 0) return null;
  return `These apply to all ${total} chats in the group. ${elsewhere} ${elsewhere === 1 ? "is" : "are"} not listed here.`;
}

function projectLabel(project: Project): string {
  return project.workspaceKind === "scratch" ? "Chat folder" : project.name;
}

export function WorkGroupMenu({
  anchor,
  block,
  plan,
  projects,
  canCreate,
  actions,
  onDismiss,
  onSetPopover,
}: {
  anchor: { x: number; y: number } | undefined;
  block: SidebarGroupBlock;
  plan: ConversationGroupPlan;
  projects: readonly Project[];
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

  const scopeNote = groupScopeNote(plan.members.length, block.members.length);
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
      aria-describedby={scopeNote ? `group-scope-${block.key}` : undefined}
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
              {projectLabel(project)}
            </button>
          ))}
        </ThreadSubmenu>
      )}
      {projects.length > 0 && <div role="separator" />}
      {scopeNote && <p className="work-group-menu-note" role="presentation" id={`group-scope-${block.key}`}>{scopeNote}</p>}
      <button type="button" role="menuitem" tabIndex={-1} disabled={plan.pin.targets.length === 0}
        onClick={select(() => actions.pin(plan.pin.pinned))}>
        <Pin size={14} />{plan.pin.pinned ? "Pin group" : "Unpin group"}
      </button>
      {plan.open && (
        <button type="button" role="menuitem" tabIndex={-1} disabled={plan.settle.length === 0} onClick={select(actions.settle)}>
          <CircleCheck size={14} />Settle group
        </button>
      )}
      {plan.reopen.length > 0 && (
        <button type="button" role="menuitem" tabIndex={-1} onClick={select(actions.reopen)}>
          <RotateCcw size={14} />Reopen group
        </button>
      )}
      <ThreadSubmenu label="Snooze group" icon={<Clock size={14} />}
        disabled={plan.snooze.length === 0 && plan.unsnooze.length === 0}
        open={submenu === "snooze"} onOpenChange={toggleSubmenu("snooze")}>
        {plan.unsnooze.length > 0 && (
          <button type="button" role="menuitem" tabIndex={-1} onClick={select(() => actions.snooze(null))}>
            <History size={14} />Unsnooze
          </button>
        )}
        {plan.snooze.length > 0 && presets.map((preset) => (
          <button type="button" role="menuitem" tabIndex={-1} key={preset.id} onClick={select(() => {
            const current = threadSnoozePresets(new Date()).find(({ id }) => id === preset.id);
            if (current) actions.snooze(current.until);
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
