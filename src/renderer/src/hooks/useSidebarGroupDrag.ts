import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { Conversation } from "@shared/contracts";

import { cancelChatDrag, currentChatDrag, registerChatListDropZone, subscribeChatDrag } from "../utils/chatDrag";
import {
  autoscrollSpeed,
  groupDropAreas,
  groupDropPreview,
  planGroupDrop,
  sameGroupPreview,
  type GroupDropArea,
} from "../utils/sidebarGroupDrop";
import { isOpenWorkSection, type SidebarGroupPreview } from "../utils/sidebarGroups";
import type { WorkIndexItem, WorkIndexLayout } from "./useSidebarWorkIndex";

const PENDING_WRITE_GRACE_MS = 1_500;
const SETTLE_MS = 150;
const SETTLE_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

interface DropPlan {
  preview: SidebarGroupPreview | null;
  arrangement: SidebarGroupPreview | null;
  folded: boolean;
}

interface DragState extends DropPlan {
  conversationId: string;
  conversationIds: readonly string[];
  refusal: string | null;
  inList: boolean;
  settling: boolean;
}

const NO_DROP: DropPlan = { preview: null, arrangement: null, folded: false };
const NOTHING_MOVING: readonly string[] = [];

interface WorkListLayouts {
  resting: WorkIndexLayout;
  drawn: WorkIndexLayout;
}

interface DropAreas {
  resting: GroupDropArea[];
  drawn: GroupDropArea[];
}

interface PendingWrite {
  preview: SidebarGroupPreview;
  ordersAtDrop: ReadonlyMap<string, number | null>;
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
  carried: (conversationId: string) => readonly string[];
  refusal: (items: readonly WorkIndexItem[], conversationIds: readonly string[]) => string | null;
  commit: (conversations: readonly Conversation[], preview: SidebarGroupPreview) => Promise<void>;
}

export interface SidebarGroupDrag {
  active: boolean;
  held: boolean;
  preview: SidebarGroupPreview | null;
  arrangement: SidebarGroupPreview | null;
  liftedConversationId: string | null;
  movingConversationIds: ReadonlySet<string>;
  refusal: string | null;
  liftMember: boolean;
  liftRef: (node: HTMLDivElement | null) => void;
  setLayouts: (resting: WorkIndexLayout, drawn: WorkIndexLayout) => void;
  cancel: () => void;
}

function dropAreas({ items, offsets, sizeOf }: WorkIndexLayout): GroupDropArea[] {
  return groupDropAreas(items, offsets, sizeOf);
}

function chatDragging(): boolean {
  return currentChatDrag() !== null;
}

function alreadyPlaced(items: readonly WorkIndexItem[], { conversationIds, group, beforeConversationId }: SidebarGroupPreview): boolean {
  if (!group) return false;
  const members = items.flatMap((item) => (
    item.kind === "thread" && item.member?.block.group.id === group.id && isOpenWorkSection(item.sectionId)
      ? [item.conversation.id]
      : []
  ));
  const dragged = new Set(conversationIds);
  const others = members.filter((id) => !dragged.has(id));
  const anchor = beforeConversationId === null ? -1 : others.indexOf(beforeConversationId);
  const index = anchor < 0 ? others.length : anchor;
  const arranged = [...others.slice(0, index), ...conversationIds, ...others.slice(index)];
  return arranged.length === members.length && arranged.every((id, position) => id === members[position]);
}

export function writeLanded(
  { preview: { group: target }, ordersAtDrop }: PendingWrite,
  conversation: (conversationId: string) => Conversation | undefined,
): boolean {
  const moved = [...ordersAtDrop].flatMap(([id, order]) => {
    const group = conversation(id);
    return group ? [{ group: group.group ?? null, order }] : [];
  });
  if (moved.length === 0) return true;
  if (target === null) return moved.every(({ group }) => group === null);
  return moved.every(({ group }) => group?.id === target.id)
    && moved.some(({ group, order }) => group!.order !== order);
}

export function useSidebarGroupDrag({
  enabled,
  canStart,
  motionEnabled,
  sidebarRef,
  navigationRef,
  streamRef,
  conversation,
  carried,
  refusal,
  commit,
}: SidebarGroupDragOptions): SidebarGroupDrag {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [pending, setPending] = useState<PendingWrite | null>(null);
  const dragging = useSyncExternalStore(subscribeChatDrag, chatDragging);
  const layoutsRef = useRef<WorkListLayouts | null>(null);
  const liftNodeRef = useRef<HTMLDivElement | null>(null);
  const geometryRef = useRef<DragGeometry | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const pendingRef = useRef<PendingWrite | null>(null);
  const areasRef = useRef<DropAreas | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const live = useRef({ enabled, canStart, conversation, carried, refusal, commit });
  live.current = { enabled, canStart, conversation, carried, refusal, commit };
  dragRef.current = drag;
  pendingRef.current = pending;

  const placeLift = useCallback((): void => {
    const node = liftNodeRef.current;
    const geometry = geometryRef.current;
    const sidebar = sidebarRef.current;
    if (!node || !geometry || !sidebar) return;
    const origin = sidebar.getBoundingClientRect();
    node.style.transform = `translate3d(${geometry.x - geometry.grabX - origin.left}px, ${geometry.y - geometry.grabY - origin.top}px, 0)`;
  }, [sidebarRef]);

  const liftRef = useCallback((node: HTMLDivElement | null): void => {
    liftNodeRef.current = node;
    if (node && geometryRef.current) node.style.width = `${geometryRef.current.width}px`;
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
        && sameGroupPreview(current.preview, next.preview)
        && sameGroupPreview(current.arrangement, next.arrangement))
    ) return;
    dragRef.current = next;
    setDrag(next);
  }, []);

  const plan = useCallback(({ conversationIds, refusal: refused, arrangement }: DragState): DropPlan => {
    const layouts = layoutsRef.current;
    const stream = streamRef.current;
    const geometry = geometryRef.current;
    const dragged = conversationIds.flatMap((id) => live.current.conversation(id) ?? []);
    if (!layouts || !stream || !geometry || refused || dragged.length === 0) return NO_DROP;
    areasRef.current ??= { resting: dropAreas(layouts.resting), drawn: dropAreas(layouts.drawn) };
    const y = geometry.y - stream.getBoundingClientRect().top;
    const target = planGroupDrop(areasRef.current.drawn, areasRef.current.resting, y, new Set(conversationIds));
    const preview = groupDropPreview(target, dragged);
    if (target.kind !== "join" || !target.folded) return { preview, arrangement: preview, folded: false };
    return { preview, arrangement: arrangement?.group ? null : arrangement, folded: true };
  }, [streamRef]);

  const setLayouts = useCallback((resting: WorkIndexLayout, drawn: WorkIndexLayout): void => {
    const redrawn = layoutsRef.current?.resting === resting;
    layoutsRef.current = { resting, drawn };
    areasRef.current = null;
    const active = dragRef.current;
    if (!active?.inList || active.settling || (redrawn && active.arrangement?.group)) return;
    update({ ...active, ...plan(active) });
  }, [plan, update]);

  const track = useCallback((_conversationId: string, x: number, y: number): boolean => {
    const geometry = geometryRef.current;
    const navigation = navigationRef.current;
    const current = dragRef.current;
    if (!geometry || !navigation || !current || current.settling) return false;
    geometry.x = x;
    geometry.y = y;
    const bounds = navigation.getBoundingClientRect();
    const inList = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    const next = inList ? plan(current) : NO_DROP;
    placeLift();
    update({ ...current, inList, ...next });
    if (!inList) {
      stopAutoscroll();
      return false;
    }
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
          update({ ...active, ...plan(active) });
        }
        scrollFrameRef.current = window.requestAnimationFrame(step);
      };
      scrollFrameRef.current = window.requestAnimationFrame(step);
    }
    return true;
  }, [navigationRef, placeLift, plan, stopAutoscroll, update]);

  useEffect(() => registerChatListDropZone({
    accepts: (conversationId) => {
      const items = layoutsRef.current?.resting.items;
      if (!items || dragRef.current || pendingRef.current || live.current.canStart?.() === false) return false;
      if (live.current.carried(conversationId).length > 1) return true;
      if (!live.current.enabled) return false;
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
      const conversationIds = live.current.carried(conversationId);
      update({
        conversationId,
        conversationIds,
        refusal: conversationIds.length > 1
          ? live.current.refusal(layoutsRef.current?.resting.items ?? [], conversationIds)
          : null,
        inList: false,
        settling: false,
        ...NO_DROP,
      });
    },
    track,
    end: (drop) => {
      stopAutoscroll();
      const current = dragRef.current;
      const geometry = geometryRef.current;
      if (!current || !geometry) return;
      const dragged = current.conversationIds.flatMap((id) => live.current.conversation(id) ?? []);
      const preview = drop ? current.preview : null;
      const unchanged = !preview
        || dragged.length !== current.conversationIds.length
        || alreadyPlaced(layoutsRef.current?.resting.items ?? [], preview);
      if (preview && !unchanged) {
        const write: PendingWrite = {
          preview,
          ordersAtDrop: new Map(dragged.map(({ id, group }) => [
            id,
            preview.group && group?.id === preview.group.id ? group.order : null,
          ])),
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
      const landing = unchanged ? null : preview;
      update({ ...current, preview: landing, arrangement: landing, settling: true });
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

  const landed = pending !== null && writeLanded(pending, conversation);
  useEffect(() => {
    if (landed) setPending(null);
  }, [landed]);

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
  const moving = shown?.conversationIds ?? preview?.conversationIds ?? NOTHING_MOVING;
  const movingConversationIds = useMemo(() => new Set(moving), [moving]);
  return {
    active: dragging || drag !== null,
    held: drag !== null && !drag.settling,
    preview,
    arrangement: shown ? shown.arrangement : preview,
    liftedConversationId: shown?.conversationId ?? null,
    movingConversationIds,
    refusal: shown?.refusal ?? null,
    liftMember: shown ? (shown.preview ? shown.preview.group !== null : Boolean(lifted?.group)) : false,
    liftRef,
    setLayouts,
    cancel,
  };
}
