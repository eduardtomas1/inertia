import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, CircleStop, MessageCircleQuestion, PanelRight, Send, ExternalLink, Trash2, X } from "lucide-react";
import type { DelegatedTaskSummary } from "@shared/orchestration-delegation";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import { HintButton } from "../HintButton";
import type { DelegatedAgentOpenTarget } from "./delegated-agents-contract";
import { isActiveDelegatedAgent, type DelegatedAgentEntry } from "./delegated-agents-model";
import { isDeliverable, isResendable, wakeAdjustable, type DelegationCommand } from "./delegation-model";
import type { DelegatedAgentCommands } from "./useDelegatedAgentCommands";

export interface DelegatedAgentMenuAnchor {
  x: number;
  y: number;
}

const ITEMS = '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)';

function Item({ children, onSelect, disabled, hint, role = "menuitem", checked, danger }: {
  children: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  hint?: string;
  role?: "menuitem" | "menuitemcheckbox";
  checked?: boolean;
  danger?: boolean;
}): React.JSX.Element {
  const explained = Boolean(disabled && hint);
  return (
    <HintButton
      role={role}
      tabIndex={-1}
      hint={explained ? hint : undefined}
      className={danger ? "delegated-agent-menu-item is-danger" : "delegated-agent-menu-item"}
      disabled={disabled && !explained}
      aria-disabled={explained || undefined}
      aria-checked={role === "menuitemcheckbox" ? Boolean(checked) : undefined}
      onClick={() => { if (!disabled) onSelect(); }}
    >
      {children}
    </HintButton>
  );
}

export function DelegatedAgentMenu({ row, task, anchor, parentConversationId, panelUnavailableReason, mainUnavailableReason, commands, onOpen, onStop, onClose }: {
  row: DelegatedAgentEntry;
  task: DelegatedTaskSummary | undefined;
  anchor: DelegatedAgentMenuAnchor;
  parentConversationId: string;
  panelUnavailableReason: string | undefined;
  mainUnavailableReason?: string | undefined;
  commands: DelegatedAgentCommands;
  onOpen: (target: DelegatedAgentOpenTarget | "primary") => void;
  onStop: () => void;
  onClose: (restoreFocus: boolean) => void;
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  useNativePreviewSuspension(true);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    menu.style.left = `${Math.max(8, Math.min(anchor.x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(anchor.y, window.innerHeight - menu.offsetHeight - 8))}px`;
    menu.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
  }, [anchor, confirming]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onClose(false);
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) onClose(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [onClose]);

  const act = (key: string, command: DelegationCommand, refusal: string): void => {
    onClose(true);
    void commands.perform(key, command, refusal);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    navigateMenuItems(event, ITEMS);
  };
  const runningTask = task?.status === "running" ? task : undefined;
  const settled = !isActiveDelegatedAgent(row.status);
  const undelivered = settled && task && isDeliverable(task) ? task : undefined;
  const canCommand = commands.available && commands.busy === null;
  const active = isActiveDelegatedAgent(row.status);
  const stoppable = active && commands.can("agent.stop");
  const cancellable = Boolean(runningTask) && commands.can("delegation.task.cancel");
  const resendable = settled && Boolean(task && isResendable(task));
  const sendable = (Boolean(undelivered) || resendable) && commands.can("delegation.delivery.send");
  const dismissable = Boolean(undelivered) && commands.can("delegation.delivery.dismiss");
  const wakeable = Boolean(task && wakeAdjustable(task)) && commands.can("delegation.wake.set");

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${row.title}`}
      className="conversation-menu delegated-agent-menu"
      data-chat-details-layer
      style={{ position: "fixed", left: anchor.x, top: anchor.y }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {confirming && runningTask ? (
        <>
          <p className="delegated-agent-menu-note">The child chat's active turn stops. Results so far stay readable.</p>
          <Item danger disabled={!canCommand} onSelect={() => act(`delegation.task.cancel:${runningTask.taskId}`,
            { type: "delegation.task.cancel", payload: { taskId: runningTask.taskId } }, "The task could not be cancelled.")}>
            <X size={14} aria-hidden="true" />Cancel task
          </Item>
          <Item onSelect={() => onClose(true)}>Keep running</Item>
        </>
      ) : (
        <>
          <Item disabled={Boolean(panelUnavailableReason)} hint={panelUnavailableReason} onSelect={() => { onClose(false); onOpen("panel"); }}>
            <PanelRight size={14} aria-hidden="true" />Open in side panel
          </Item>
          <Item disabled={Boolean(mainUnavailableReason)} hint={mainUnavailableReason} onSelect={() => { onClose(false); onOpen("main"); }}>
            <ExternalLink size={14} aria-hidden="true" />Open in main view
          </Item>
          {runningTask?.needsAction && commands.can(runningTask.needsAction.kind === "approval" ? "agent.approval.respond" : "agent.input.respond") && (
            <Item onSelect={() => { onClose(false); onOpen("primary"); }}>
              <MessageCircleQuestion size={14} aria-hidden="true" />
              {runningTask.needsAction.kind === "approval" ? "Review the approval" : "Answer the question"}
            </Item>
          )}
          {(stoppable || cancellable || sendable || dismissable || wakeable) && <div role="separator" />}
          {stoppable && (
            <Item danger disabled={!canCommand} onSelect={() => { onClose(true); onStop(); }}>
              <CircleStop size={14} aria-hidden="true" />Stop agent
            </Item>
          )}
          {cancellable && runningTask && (
            <Item danger disabled={!canCommand} onSelect={() => setConfirming(true)}>
              <X size={14} aria-hidden="true" />Cancel task…
            </Item>
          )}
          {sendable && (
            <Item disabled={!canCommand} onSelect={() => act(`delegation.delivery.send:${parentConversationId}`,
              { type: "delegation.delivery.send", payload: { parentConversationId } }, "The results could not be sent to this chat.")}>
              <Send size={14} aria-hidden="true" />Continue with results
            </Item>
          )}
          {dismissable && undelivered && (
            <Item disabled={!canCommand} onSelect={() => act(`delegation.delivery.dismiss:${undelivered.taskId}`,
              { type: "delegation.delivery.dismiss", payload: { parentConversationId, taskIds: [undelivered.taskId] } },
              "The result could not be dismissed.")}>
              <Trash2 size={14} aria-hidden="true" />Dismiss result
            </Item>
          )}
          {wakeable && task && (
            <Item role="menuitemcheckbox" checked={task.wakeArmed} disabled={!canCommand} onSelect={() => act(`delegation.wake.set:${task.taskId}`,
              { type: "delegation.wake.set", payload: { taskId: task.taskId, armed: !task.wakeArmed } },
              "The automatic continue could not be changed.")}>
              <Check size={14} aria-hidden="true" className="delegated-agent-menu-check" />Continue this chat when it finishes
            </Item>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
