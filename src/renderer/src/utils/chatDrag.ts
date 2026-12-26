import type { PointerEvent as ReactPointerEvent } from "react";

import type { SplitDropRect } from "./splitConversation";
import type { SplitDropPlan } from "./splitLayout";

interface ChatDragSource {
  conversationId: string;
  title: string;
  split?: boolean;
  list?: boolean;
}

export interface ChatDragTarget extends SplitDropRect {
  plan: SplitDropPlan;
}

interface ChatDrag {
  conversationId: string;
  title: string;
  x: number;
  y: number;
  target: ChatDragTarget | null;
  inList: boolean;
}

interface ChatDropTarget {
  resolve: (conversationId: string, x: number, y: number) => ChatDragTarget | null;
  drop: (conversationId: string, target: ChatDragTarget) => void;
}

export interface ChatListDropZone {
  accepts: (conversationId: string) => boolean;
  begin: (conversationId: string, x: number, y: number) => void;
  track: (conversationId: string, x: number, y: number) => boolean;
  end: (drop: boolean) => void;
}

const DRAG_THRESHOLD_PX = 6;
const listeners = new Set<() => void>();
let current: ChatDrag | null = null;
let dropTarget: ChatDropTarget | null = null;
let listZone: ChatListDropZone | null = null;
let cancelCurrent: (() => void) | null = null;

function publish(next: ChatDrag | null): void {
  current = next;
  for (const listener of listeners) listener();
}

export function subscribeChatDrag(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function currentChatDrag(): ChatDrag | null {
  return current;
}

export function registerChatDropTarget(target: ChatDropTarget): () => void {
  dropTarget = target;
  return () => {
    if (dropTarget === target) dropTarget = null;
  };
}

export function registerChatListDropZone(zone: ChatListDropZone): () => void {
  listZone = zone;
  return () => {
    if (listZone === zone) listZone = null;
  };
}

export function cancelChatDrag(): void {
  cancelCurrent?.();
}

export function startChatDrag(
  event: ReactPointerEvent<HTMLElement>,
  source: ChatDragSource,
  onStart?: () => void,
): void {
  if (event.button !== 0 || current) return;
  const split = source.split !== false;
  const list = source.list && listZone?.accepts(source.conversationId) ? listZone : null;
  if (!split && !list) return;
  const { pointerId, clientX: startX, clientY: startY } = event;
  const element = event.currentTarget;
  let dragging = false;
  let dragged = false;

  const move = (moveEvent: PointerEvent): void => {
    if (moveEvent.pointerId !== pointerId) return;
    if ((moveEvent.buttons & 1) === 0) {
      finish(false);
      return;
    }
    if (!dragging) {
      if (
        dragged
        || Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY)
          < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      dragging = true;
      dragged = true;
      if (element.isConnected) element.setPointerCapture?.(pointerId);
      document.documentElement.dataset.chatDrag = "active";
      list?.begin(source.conversationId, startX, startY);
      onStart?.();
    }
    const inList = list?.track(source.conversationId, moveEvent.clientX, moveEvent.clientY) ?? false;
    publish({
      conversationId: source.conversationId,
      title: source.title,
      x: moveEvent.clientX,
      y: moveEvent.clientY,
      target: split && !inList
        ? dropTarget?.resolve(source.conversationId, moveEvent.clientX, moveEvent.clientY) ?? null
        : null,
      inList,
    });
  };
  const release = (upEvent: PointerEvent): void => {
    if (upEvent.pointerId === pointerId) finish(true);
  };
  const cancel = (): void => finish(false);
  const cancelOnEscape = (keyEvent: KeyboardEvent): void => {
    if (keyEvent.key !== "Escape" || !dragging) return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    stopDragging(false);
  };
  const swallowClick = (clickEvent: MouseEvent): void => {
    clickEvent.preventDefault();
    clickEvent.stopPropagation();
  };

  function stopDragging(drop: boolean): ChatDrag | null {
    const drag = current;
    dragging = false;
    delete document.documentElement.dataset.chatDrag;
    publish(null);
    list?.end(drop && drag?.inList === true);
    return drag;
  }

  function finish(drop: boolean): void {
    if (cancelCurrent === cancel) cancelCurrent = null;
    document.removeEventListener("pointermove", move, true);
    document.removeEventListener("pointerup", release, true);
    document.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", cancelOnEscape, true);
    window.removeEventListener("blur", cancel);
    if (!dragged) return;
    const drag = dragging ? stopDragging(drop) : null;
    window.addEventListener("click", swallowClick, { capture: true, once: true });
    window.setTimeout(() => {
      window.removeEventListener("click", swallowClick, true);
    }, 0);
    if (drop && drag?.target) dropTarget?.drop(drag.conversationId, drag.target);
  }

  cancelCurrent = cancel;
  document.addEventListener("pointermove", move, true);
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", cancelOnEscape, true);
  window.addEventListener("blur", cancel);
}
