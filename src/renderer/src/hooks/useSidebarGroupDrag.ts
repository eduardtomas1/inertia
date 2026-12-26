import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { Conversation } from "@shared/contracts";

import { cancelChatDrag, currentChatDrag, registerChatListDropZone, subscribeChatDrag } from "../utils/chatDrag";
import {
  autoscrollSpeed,
  groupDropPreview,
  groupDropRows,
  planGroupDrop,
  sameGroupPreview,
  type GroupDropRow,
} from "../utils/sidebarGroupDrop";
import { isOpenWorkSection, type SidebarGroupPreview } from "../utils/sidebarGroups";
import type { WorkIndexItem, WorkIndexLayout } from "./useSidebarWorkIndex";

const PENDING_WRITE_GRACE_MS = 1_500;
const SETTLE_MS = 150;
const SETTLE_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

interface DropPlan {
  preview: SidebarGroupPreview | null;
  folded: boolean;
}

interface DragState extends DropPlan {
  conversationId: string;
  inList: boolean;
  settling: boolean;
}

const NO_DROP: DropPlan = { preview: null, folded: false };

interface PendingWrite {
  conversationId: string;
  preview: SidebarGroupPreview;
  orderAtDrop: number | null;
}

interface DragGeometry {
  grabX: number;
  grabY: number;
  width: number;
  x: number;
  y: number;
}

interface SidebarGroupDragOptions {
  enabled: boolean;
  canStart?: () => boolean;
  motionEnabled: boolean;
  sidebarRef: RefObject<HTMLElement | null>;
  navigationRef: RefObject<HTMLElement | null>;
  streamRef: RefObject<HTMLElement | null>;
  conversation: (conversationId: string) => Conversation | undefined;
  commit: (conversation: Conversation, preview: SidebarGroupPreview) => Promise<void>;
}

export interface SidebarGroupDrag {
  active: boolean;
  held: boolean;
  preview: SidebarGroupPreview | null;
  liftedConversationId: string | null;
  movingConversationId: string | null;
  overFolded: boolean;
  liftMember: boolean;
  liftRef: (node: HTMLDivElement | null) => void;
  setRestingLayout: (layout: WorkIndexLayout) => void;
  cancel: () => void;
}

function chatDragging(): boolean {
  return currentChatDrag() !== null;
}

function nextMemberId(items: readonly WorkIndexItem[], conversationId: string): string | null {
  const index = items.findIndex((item) => item.kind === "thread" && item.conversation.id === conversationId);
  const item = items[index];
  if (item?.kind !== "thread" || !item.member) return null;
  for (let next = index + 1; next < items.length; next += 1) {
    const candidate = items[next]!;
    if (candidate.kind === "watcher") continue;
    return candidate.kind === "thread" && candidate.member?.block.key === item.member.block.key
      ? candidate.conversation.id
      : null;
  }
  return null;
}

export function writeLanded(pending: PendingWrite, conversation: Conversation | undefined): boolean {
  if (!conversation) return true;
  const group = conversation.group ?? null;
  const target = pending.preview.group;
  if (target === null) return group === null;
  return group?.id === target.id && group.order !== pending.orderAtDrop;
}

export function useSidebarGroupDrag({
  enabled,
  canStart,
  motionEnabled,
  sidebarRef,
  navigationRef,
  streamRef,
  conversation,
  commit,
}: SidebarGroupDragOptions): SidebarGroupDrag {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [pending, setPending] = useState<PendingWrite | null>(null);
  const dragging = useSyncExternalStore(subscribeChatDrag, chatDragging);
  const layoutRef = useRef<WorkIndexLayout | null>(null);
  const liftNodeRef = useRef<HTMLDivElement | null>(null);
  const geometryRef = useRef<DragGeometry | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const pendingRef = useRef<PendingWrite | null>(null);
  const rowsRef = useRef<GroupDropRow[] | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const live = useRef({ enabled, canStart, conversation, commit });
  live.current = { enabled, canStart, conversation, commit };
  dragRef.current = drag;
  pendingRef.current = pending;

  const placeLift = useCallback((): void => {
    const node = liftNodeRef.current;
    const geometry = geometryRef.current;
    const sidebar = sidebarRef.current;
    if (!node || !geometry || !sidebar) return;
    const origin = sidebar.getBoundingClientRect();
    node.style.width = `${geometry.width}px`;
    node.style.transform = `translate3d(${geometry.x - geometry.grabX - origin.left}px, ${geometry.y - geometry.grabY - origin.top}px, 0)`;
  }, [sidebarRef]);

  const liftRef = useCallback((node: HTMLDivElement | null): void => {
    liftNodeRef.current = node;
    placeLift();
  }, [placeLift]);

  const stopAutoscroll = useCallback((): void => {
    if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = null;
  }, []);

  const update = useCallback((next: DragState | null): void => {
    const current = dragRef.current;
    if (
      current === next
      || (current && next
        && current.conversationId === next.conversationId
        && current.inList === next.inList
        && current.settling === next.settling
        && current.folded === next.folded
        && sameGroupPreview(current.preview, next.preview))
    ) return;
    dragRef.current = next;
    setDrag(next);
  }, []);

  const plan = useCallback((conversationId: string): DropPlan => {
    const layout = layoutRef.current;
    const stream = streamRef.current;
    const geometry = geometryRef.current;
    const dragged = live.current.conversation(conversationId);
    if (!layout || !stream || !geometry || !dragged) return NO_DROP;
    rowsRef.current ??= groupDropRows(layout.items, layout.offsets, layout.sizeOf);
    const y = geometry.y - stream.getBoundingClientRect().top;
    const target = planGroupDrop(rowsRef.current, y, conversationId);
    return { preview: groupDropPreview(target, dragged), folded: target.kind === "join" && target.folded };
  }, [streamRef]);

  const setRestingLayout = useCallback((layout: WorkIndexLayout): void => {
    layoutRef.current = layout;
    rowsRef.current = null;
    const active = dragRef.current;
    if (active?.inList && !active.settling) update({ ...active, ...plan(active.conversationId) });
  }, [plan, update]);

  const track = useCallback((conversationId: string, x: number, y: number): boolean => {
    const geometry = geometryRef.current;
    const navigation = navigationRef.current;
    const current = dragRef.current;
    if (!geometry || !navigation || !current || current.settling) return false;
    geometry.x = x;
    geometry.y = y;
    placeLift();
    const bounds = navigation.getBoundingClientRect();
    const inList = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    if (!inList) {
      stopAutoscroll();
      update({ conversationId, inList: false, settling: false, ...NO_DROP });
      return false;
    }
    update({ conversationId, inList: true, settling: false, ...plan(conversationId) });
    const speed = autoscrollSpeed(y, bounds.top, bounds.bottom);
    if (speed === 0) {
      stopAutoscroll();
    } else if (scrollFrameRef.current === null) {
      const step = (): void => {
        scrollFrameRef.current = null;
        const active = dragRef.current;
        const pointer = geometryRef.current;
        const scroller = navigationRef.current;
        if (!active?.inList || active.settling || !pointer || !scroller) return;
        const edges = scroller.getBoundingClientRect();
        const delta = autoscrollSpeed(pointer.y, edges.top, edges.bottom);
        if (delta === 0) return;
        const before = scroller.scrollTop;
        scroller.scrollTop = before + delta;
        if (scroller.scrollTop !== before) {
          update({ ...active, ...plan(active.conversationId) });
        }
        scrollFrameRef.current = window.requestAnimationFrame(step);
      };
      scrollFrameRef.current = window.requestAnimationFrame(step);
    }
    return true;
  }, [navigationRef, placeLift, plan, stopAutoscroll, update]);

  useEffect(() => registerChatListDropZone({
    accepts: (conversationId) => {
      const items = layoutRef.current?.items;
      if (!live.current.enabled || !items || dragRef.current || pendingRef.current) return false;
      if (live.current.canStart?.() === false) return false;
      const item = items.find((candidate) => candidate.kind === "thread" && candidate.conversation.id === conversationId);
      if (item?.kind !== "thread" || !isOpenWorkSection(item.sectionId)) return false;
      return Boolean(item.member)
        || items.some((candidate) => candidate.kind === "group" && isOpenWorkSection(candidate.block.sectionId));
    },
    begin: (conversationId, x, y) => {
      const row = [...(navigationRef.current?.querySelectorAll<HTMLElement>("[data-work-focus-id]") ?? [])]
        .find((candidate) => candidate.dataset.workFocusId === `thread:${conversationId}`)
        ?.closest<HTMLElement>(".work-index-static-item, .work-index-virtual-item");
      const bounds = row?.getBoundingClientRect();
      const stream = streamRef.current?.getBoundingClientRect();
      geometryRef.current = {
        grabX: bounds ? x - bounds.left : 0,
        grabY: bounds ? y - bounds.top : 0,
        width: bounds?.width ?? stream?.width ?? 0,
        x,
        y,
      };
      update({ conversationId, inList: false, settling: false, ...NO_DROP });
    },
    track,
    end: (drop) => {
      stopAutoscroll();
      const current = dragRef.current;
      const geometry = geometryRef.current;
      if (!current || !geometry) return;
      const dragged = live.current.conversation(current.conversationId);
      const preview = drop ? current.preview : null;
      const unchanged = !preview || !dragged || (
        preview.group !== null
        && preview.group.id === dragged.group?.id
        && preview.beforeConversationId === nextMemberId(layoutRef.current?.items ?? [], dragged.id)
      );
      if (preview && dragged && !unchanged) {
        const write: PendingWrite = {
          conversationId: dragged.id,
          preview,
          orderAtDrop: preview.group?.id === dragged.group?.id ? dragged.group?.order ?? null : null,
        };
        pendingRef.current = write;
        setPending(write);
        const release = (): void => {
          window.setTimeout(() => {
            setPending((active) => (active === write ? null : active));
          }, PENDING_WRITE_GRACE_MS);
        };
        live.current.commit(dragged, preview).then(release, () => {
          setPending((active) => (active === write ? null : active));
        });
      }
      if (!current.inList) {
        geometryRef.current = null;
        update(null);
        return;
      }
      update({ ...current, preview: unchanged ? null : preview, settling: true });
    },
  }), [navigationRef, stopAutoscroll, streamRef, track, update]);

  const settling = drag?.settling === true;
  useLayoutEffect(() => {
    if (!settling) return;
    const finish = (): void => {
      geometryRef.current = null;
      update(null);
    };
    const node = liftNodeRef.current;
    const sidebar = sidebarRef.current;
    const gap = streamRef.current?.querySelector<HTMLElement>("[data-work-drag-gap]");
    if (!motionEnabled || !node || !sidebar || !gap || typeof node.animate !== "function") {
      finish();
      return;
    }
    const origin = sidebar.getBoundingClientRect();
    const slot = (gap.closest<HTMLElement>(".work-index-static-item, .work-index-virtual-item") ?? gap)
      .getBoundingClientRect();
    const animation = node.animate([
      { transform: node.style.transform },
      { transform: `translate3d(${slot.left - origin.left}px, ${slot.top - origin.top}px, 0)` },
    ], { duration: SETTLE_MS, easing: SETTLE_EASING, fill: "forwards" });
    animation.addEventListener("finish", finish, { once: true });
    animation.addEventListener("cancel", finish, { once: true });
    return () => {
      void animation.finished.catch(() => undefined);
      animation.cancel();
    };
  }, [motionEnabled, settling, sidebarRef, streamRef, update]);

  const pendingConversation = pending ? conversation(pending.conversationId) : undefined;
  useEffect(() => {
    if (pending && writeLanded(pending, pendingConversation)) setPending(null);
  }, [pending, pendingConversation]);

  useEffect(() => stopAutoscroll, [stopAutoscroll]);

  const cancel = useCallback((): void => {
    cancelChatDrag();
    stopAutoscroll();
    geometryRef.current = null;
    update(null);
  }, [stopAutoscroll, update]);

  const shown = drag && (drag.inList || drag.settling) ? drag : null;
  const preview = shown ? shown.preview : drag ? null : pending?.preview ?? null;
  const lifted = shown ? conversation(shown.conversationId) : undefined;
  return {
    active: dragging || drag !== null,
    held: drag !== null && !drag.settling,
    preview,
    liftedConversationId: shown?.conversationId ?? null,
    movingConversationId: shown?.conversationId ?? preview?.conversationId ?? null,
    overFolded: shown !== null && !shown.settling && shown.folded,
    liftMember: shown ? (shown.preview ? shown.preview.group !== null : Boolean(lifted?.group)) : false,
    liftRef,
    setRestingLayout,
    cancel,
  };
}
