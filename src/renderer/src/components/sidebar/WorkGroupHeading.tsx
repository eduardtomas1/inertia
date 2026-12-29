import type { ReactNode } from "react";
import clsx from "clsx";
import { ChevronRight, Ellipsis, ListTree } from "lucide-react";

import type { SidebarGroupBlock } from "../../utils/sidebarGroups";
import type { WorkSignal } from "../../utils/sidebarModel";
import { IconButton } from "../ui";
import "./work-groups.css";

const URGENT_LABELS: Record<WorkSignal, string> = {
  approval: "a chat needs approval",
  input: "a chat needs input",
  "pull-request": "a pull request needs attention",
  failed: "a chat failed",
  limited: "a chat reached a usage limit",
  working: "a chat is working",
  waiting: "a chat is waiting",
  unread: "a chat has a new completion",
};

function groupCountLabel(listed: number, total: number): string {
  return total > listed ? `${listed} of ${total}` : `${listed}`;
}

function groupSizeLabel(listed: number, total: number): string {
  const size = `group of ${total} ${total === 1 ? "chat" : "chats"}`;
  return total > listed ? `${size}, ${listed} listed here` : size;
}

export function WorkGroupHeading({
  block,
  listed,
  total,
  expanded,
  active,
  dropTarget,
  urgentStatus,
  menuOpen,
  menu,
  rename,
  setMenuTrigger,
  onToggle,
  onOpenMenu,
}: {
  block: SidebarGroupBlock;
  listed: number;
  total: number;
  expanded: boolean;
  active: boolean;
  dropTarget: boolean;
  urgentStatus: WorkSignal | null;
  menuOpen: boolean;
  menu: ReactNode;
  rename: ReactNode;
  setMenuTrigger: (node: HTMLButtonElement | null) => void;
  onToggle: () => void;
  onOpenMenu: ((anchor: { x: number; y: number }) => void) | undefined;
}): React.JSX.Element {
  const { name } = block.group;
  const size = Math.max(total, listed);
  const cue = expanded ? null : urgentStatus;
  const label = [
    name,
    groupSizeLabel(listed, size),
    cue ? URGENT_LABELS[cue] : null,
  ].filter(Boolean).join(", ");
  return (
    <div
      className={clsx(
        "work-group-heading",
        active && "is-active",
        menuOpen && "has-open-menu",
        dropTarget && "is-drop-target",
      )}
      role="presentation"
      data-sidebar-motion-id={`group:${block.key}`}
      data-work-section={block.sectionId}
      onContextMenu={(event) => {
        if (!onOpenMenu || (event.target as HTMLElement).closest("input")) return;
        event.preventDefault();
        onOpenMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {rename ?? (
        <button
          type="button"
          className="work-group-toggle"
          data-sidebar-nav
          data-work-focus-id={`group:${block.key}`}
          aria-expanded={expanded}
          aria-label={label}
          aria-description={onOpenMenu ? "Right-click or press Shift+F10 for group actions." : undefined}
          onClick={onToggle}
          onKeyDown={(event) => {
            if (!onOpenMenu || (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))) return;
            event.preventDefault();
            event.stopPropagation();
            const bounds = event.currentTarget.getBoundingClientRect();
            onOpenMenu({ x: bounds.right, y: bounds.bottom });
          }}
        >
          <ChevronRight size={14} className="work-group-chevron" aria-hidden="true" />
          <ListTree size={14} className="work-group-tree" aria-hidden="true" />
          <span className="work-group-name">{name}</span>
          {cue && (
            <span className="work-group-cue" data-status={cue} aria-hidden="true">
              <span className="work-status-dot" />
            </span>
          )}
          <span className="work-group-count" aria-hidden="true">{groupCountLabel(listed, size)}</span>
        </button>
      )}
      {onOpenMenu && <IconButton
        ref={setMenuTrigger}
        label={`Group actions for ${name}`}
        className="work-group-menu-button"
        data-work-focus-owner={`group:${block.key}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          onOpenMenu({ x: bounds.left, y: bounds.bottom + 2 });
        }}
      >
        <Ellipsis size={14} />
      </IconButton>}
      {menuOpen && menu}
    </div>
  );
}
