import { useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, Clock, Group, History, Pin, RotateCcw, Ungroup } from "lucide-react";
import type { Conversation, WorkspaceRun } from "@shared/contracts";
import type { ConversationSelectionChange } from "@shared/conversation-selection";

import { threadSnoozePresets } from "../../../../shared/thread-organization";
import { useFloatingMenu, type FloatingMenuAnchor } from "../../hooks/useFloatingMenu";
import { conversationGroupPlan } from "../../utils/conversationGroupPlan";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import { chatCount } from "../../utils/sidebarSelection";
import { HintButton } from "../HintButton";
import { conversationGroupChoices } from "./conversationGroupMenu";
import { changeSelection, moveSelection, startGroupWith } from "./selectionActions";
import type { SidebarGroupActions } from "./SidebarGroupActions";
import { ThreadSubmenu } from "./ThreadSubmenu";
import "./thread-actions.css";

type DismissReason = "selection" | "context-change";

export function SidebarSelectionMenu({
  anchor,
  openedOn,
  selected,
  conversations,
  runs,
  now,
  watching,
  actions,
  onDismiss,
  onSetPopover,
}: {
  anchor: FloatingMenuAnchor | undefined;
  openedOn: string;
  selected: readonly Conversation[];
  conversations: readonly Conversation[];
  runs: readonly WorkspaceRun[];
  now: number;
  watching: boolean;
  actions: SidebarGroupActions;
  onDismiss: (reason: DismissReason) => void;
  onSetPopover: (node: HTMLDivElement | null) => void;
}): React.JSX.Element {
  const [submenu, setSubmenu] = useState<"snooze" | "group" | null>(null);
  const [presets] = useState(() => threadSnoozePresets(new Date()));
  const setMenuRef = useFloatingMenu({ anchor, onDismiss, onSetPopover });
  const plan = useMemo(() => conversationGroupPlan(selected, runs, now), [now, runs, selected]);
  const grouped = selected.filter(({ group }) => group);
  const sharedGroupId = grouped.length === selected.length
    && grouped.every(({ group }) => group!.id === grouped[0]!.group!.id)
    ? grouped[0]!.group!.id
    : undefined;
  const choices = useMemo(
    () => conversationGroupChoices(conversations, runs, sharedGroupId, now),
    [conversations, now, runs, sharedGroupId],
  );

  const select = (run: () => void, restoreFocus = true) => (): void => {
    onDismiss(restoreFocus ? "selection" : "context-change");
    run();
  };
  const change = (targets: readonly Conversation[], value: ConversationSelectionChange): (() => void) => (
    select(() => void changeSelection(actions, targets, value).catch(() => undefined))
  );
  const move = (targets: readonly Conversation[], group: { id: string; name: string } | null): (() => void) => (
    select(() => void moveSelection(actions, targets, group).catch(() => undefined))
  );
  const item = (label: ReactNode, onClick: () => void, icon?: ReactNode, key?: string): React.JSX.Element => (
    <button type="button" role="menuitem" tabIndex={-1} key={key} onClick={onClick}>{icon}{label}</button>
  );
  const toggleSubmenu = (name: "snooze" | "group") => (open: boolean): void => {
    setSubmenu((current) => (open ? name : current === name ? null : current));
  };
  const { pin, settle, reopen, snooze, unsnooze } = plan;
  const groupLabel = `${grouped.length > 0 ? "Move" : "Add"} ${chatCount(selected.length)} to group`;

  return createPortal(
    <div
      ref={setMenuRef}
      id={`conversation-actions-${openedOn}`}
      className="conversation-menu thread-actions-popover"
      role="menu"
      aria-label={`Actions for ${chatCount(selected.length)}`}
      data-work-focus-owner={`thread-actions:${openedOn}`}
      onKeyDown={(event) => navigateMenuItems(event, ":scope > button:not(:disabled), :scope > .thread-submenu-owner > button:not(:disabled)")}
    >
      {item(
        `${pin.pinned ? "Pin" : "Unpin"} ${chatCount(pin.targets.length)}`,
        change(pin.targets, { kind: "pin", pinned: pin.pinned }),
        <Pin size={14} />,
      )}
      {settle.length > 0 && item(
        `Settle ${chatCount(settle.length)}`,
        change(settle, { kind: "settle", settled: true }),
        <CircleCheck size={14} />,
      )}
      {reopen.length > 0 && item(
        `Reopen ${chatCount(reopen.length)}`,
        change(reopen, { kind: "settle", settled: false }),
        <RotateCcw size={14} />,
      )}
      {(snooze.length > 0 || unsnooze.length > 0) && (
        <ThreadSubmenu
          label={snooze.length > 0 ? `Snooze ${chatCount(snooze.length)}` : "Snooze"}
          icon={<Clock size={14} />}
          open={submenu === "snooze"}
          onOpenChange={toggleSubmenu("snooze")}
        >
          {unsnooze.length > 0 && item(
            `Unsnooze ${chatCount(unsnooze.length)}`,
            change(unsnooze, { kind: "snooze", until: null }),
            <History size={14} />,
          )}
          {snooze.length > 0 && presets.map(({ id, label }) => item(
            label,
            select(() => {
              const until = threadSnoozePresets(new Date()).find((preset) => preset.id === id)?.until;
              if (until) void changeSelection(actions, snooze, { kind: "snooze", until }).catch(() => undefined);
            }),
            undefined,
            id,
          ))}
        </ThreadSubmenu>
      )}
      <div role="separator" />
      {watching ? (
        <HintButton role="menuitem" tabIndex={-1} aria-disabled="true" hint="A watcher stays with the chat it watches.">
          <Group size={14} />{groupLabel}
        </HintButton>
      ) : (
        <ThreadSubmenu
          label={groupLabel}
          icon={<Group size={14} />}
          open={submenu === "group"}
          onOpenChange={toggleSubmenu("group")}
        >
          {choices.map(({ id, name, snoozed }) => item(
            <>
              <span className="thread-menu-group-name">{name}</span>
              {snoozed && <span className="thread-menu-group-state">Snoozed</span>}
            </>,
            move(selected, { id, name }),
            undefined,
            id,
          ))}
          {choices.length > 0 && <div role="separator" />}
          {item("New group", select(() => startGroupWith(actions, selected), false))}
        </ThreadSubmenu>
      )}
      {grouped.length > 0 && item(
        `Remove ${chatCount(grouped.length)} from group`,
        move(grouped, null),
        <Ungroup size={14} />,
      )}
    </div>,
    document.body,
  );
}
