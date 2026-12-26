import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Conversation } from "@shared/contracts";

import {
  entryThreads,
  groupExpanded,
  groupStartsCollapsed,
  type SidebarGroupBlock,
  type SidebarSectionEntry,
} from "../utils/sidebarGroups";
import type { SidebarThreadView, SidebarWorkSectionId } from "../utils/sidebarModel";
import type { SidebarWorkSection } from "../utils/sidebarSections";
import { useSidebarIndexMotion } from "./useSidebarIndexMotion";
import "../sidebar-work-index.css";

const WORK_INDEX_VIRTUALIZATION_THRESHOLD = 60;
const WORK_INDEX_INITIAL_HEIGHT = 720;
const WORK_INDEX_OVERSCAN = 8;
export const WORK_ROW_HEIGHT = 46;
export const WORK_ROW_COMPACT_HEIGHT = 40;
const WORK_WATCHER_ROW_HEIGHT = 30;
export const WORK_SECTION_HEIGHT = 34;
const WORK_SHOW_MORE_HEIGHT = 30;
export const WORK_GROUP_HEIGHT = 32;
export const WORK_PAGE_SIZE = 10;

export const COLLAPSIBLE_WORK_SECTIONS: ReadonlySet<SidebarWorkSectionId> = new Set(["snoozed", "done"]);
const PAGINATED_WORK_SECTIONS = ["idle", "done"] as const;

export type PaginatedWorkSectionId = typeof PAGINATED_WORK_SECTIONS[number];
export type WorkPages = Readonly<Record<PaginatedWorkSectionId, number>>;

export const INITIAL_WORK_PAGES: WorkPages = { idle: WORK_PAGE_SIZE, done: WORK_PAGE_SIZE };

export function paginatedSection(sectionId: SidebarWorkSectionId): PaginatedWorkSectionId | null {
  return PAGINATED_WORK_SECTIONS.find((candidate) => candidate === sectionId) ?? null;
}

export interface WorkGroupMember {
  block: SidebarGroupBlock;
  last: boolean;
}

export type WorkIndexItem =
  | {
      id: `section:${SidebarWorkSectionId}`;
      kind: "section";
      section: SidebarWorkSection;
      expanded: boolean;
      disclosure: boolean;
    }
  | {
      id: `group:${string}`;
      kind: "group";
      block: SidebarGroupBlock;
      expanded: boolean;
    }
  | {
      id: `thread:${string}`;
      kind: "thread";
      conversation: Conversation;
      position: number;
      sectionId: SidebarWorkSectionId;
      member?: WorkGroupMember;
      lifted?: boolean;
    }
  | {
      id: `watcher:${string}`;
      kind: "watcher";
      conversation: Conversation;
      parentId: string;
      position: number;
      sectionId: SidebarWorkSectionId;
      member?: WorkGroupMember;
    }
  | {
      id: `show-more:${PaginatedWorkSectionId}`;
      kind: "show-more";
      sectionId: PaginatedWorkSectionId;
      remaining: number;
    };

function visibleWorkRange(
  offsets: readonly number[],
  estimateSize: (index: number) => number,
  start: number,
  height: number,
): [first: number, last: number] {
  let first = 0;
  while (first < offsets.length && offsets[first]! + estimateSize(first) < start) {
    first += 1;
  }
  let last = first;
  while (last < offsets.length && offsets[last]! <= start + height) last += 1;
  return [first, last];
}

export function sidebarWorkLayoutKey(
  compact: boolean,
  items: readonly { id: string }[],
): string {
  let key = compact ? "1" : "0";
  for (let index = 0; index < items.length; index += 1) {
    key += `\0${items[index]!.id}`;
  }
  return key;
}

interface SidebarWorkIndexOptions {
  activeConversationId: string | null;
  compact: boolean;
  pages: WorkPages;
  enabled: boolean;
  expandedSections: ReadonlySet<SidebarWorkSectionId>;
  foldedInSearch: ReadonlySet<string>;
  groupToggles: ReadonlySet<string>;
  liftedConversationId: string | null;
  motionEnabled: boolean;
  navigationRef: RefObject<HTMLDivElement | null>;
  searchActive: boolean;
  sections: SidebarWorkSection[];
  streamRef: RefObject<HTMLDivElement | null>;
  watchersByParent?: ReadonlyMap<string, SidebarThreadView>;
}

export function useSidebarWorkIndex({
  activeConversationId,
  compact,
  pages,
  enabled,
  expandedSections,
  foldedInSearch,
  groupToggles,
  liftedConversationId,
  motionEnabled,
  navigationRef,
  searchActive,
  sections,
  streamRef,
  watchersByParent,
}: SidebarWorkIndexOptions) {
  const [retainedIdentity, setRetainedIdentity] = useState<string | null>(null);
  const items = useMemo<WorkIndexItem[]>(() => {
    const next: WorkIndexItem[] = [];
    let threadPosition = 0;
    const holdsActive = (entry: SidebarSectionEntry): boolean => activeConversationId !== null
      && entryThreads(entry).some(({ conversation }) => (
        conversation.id === activeConversationId
        || watchersByParent?.get(conversation.id)?.conversation.id === activeConversationId
      ));
    for (const section of sections) {
      if (section.entries.length === 0) continue;
      const collapsible = COLLAPSIBLE_WORK_SECTIONS.has(section.id);
      const disclosure = collapsible && !searchActive;
      const expanded = !disclosure || expandedSections.has(section.id);
      next.push({
        id: `section:${section.id}`,
        kind: "section",
        section,
        expanded,
        disclosure,
      });
      const pageId = paginatedSection(section.id);
      const { entries } = section;
      const limit = pageId ? pages[pageId] : entries.length;
      const shown = expanded ? entries.filter((entry, index) => index < limit || holdsActive(entry)) : [];
      const pushThread = ({ conversation }: SidebarThreadView, member?: WorkGroupMember): void => {
        threadPosition += 1;
        const lifted = conversation.id === liftedConversationId;
        next.push({
          id: `thread:${conversation.id}`,
          kind: "thread",
          conversation,
          position: threadPosition,
          sectionId: section.id,
          ...(member ? { member } : {}),
          ...(lifted ? { lifted } : {}),
        });
        const watcher = lifted ? undefined : watchersByParent?.get(conversation.id);
        if (watcher) {
          threadPosition += 1;
          next.push({
            id: `watcher:${watcher.conversation.id}`,
            kind: "watcher",
            conversation: watcher.conversation,
            parentId: conversation.id,
            position: threadPosition,
            sectionId: section.id,
            ...(member ? { member } : {}),
          });
        }
      };
      for (const entry of shown) {
        if (entry.kind === "thread") {
          pushThread(entry.thread);
          continue;
        }
        const { block } = entry;
        const open = searchActive
          ? !foldedInSearch.has(block.key)
          : groupExpanded(groupToggles, block.key, groupStartsCollapsed(section.id));
        next.push({ id: `group:${block.key}`, kind: "group", block, expanded: open });
        const members = open
          ? block.members
          : block.members.filter(({ conversation }) => conversation.id === activeConversationId);
        members.forEach((thread, index) => pushThread(thread, { block, last: index === members.length - 1 }));
      }
      if (expanded && pageId && shown.length < entries.length) {
        const listed = shown.reduce((count, entry) => count + entryThreads(entry).length, 0);
        next.push({
          id: `show-more:${pageId}`,
          kind: "show-more",
          sectionId: pageId,
          remaining: section.threads.length - listed,
        });
      }
    }
    return next;
  }, [
    activeConversationId,
    expandedSections,
    foldedInSearch,
    groupToggles,
    liftedConversationId,
    pages,
    searchActive,
    sections,
    watchersByParent,
  ]);
  const {
    focusOrder,
    indexByIdentity,
    navigationOrder,
    visibleConversationIds,
  } = useMemo(() => {
    const focus: string[] = [];
    const indexes = new Map<string, number>();
    const navigation: string[] = [];
    const visible = new Set<string>();
    items.forEach((item, index) => {
      indexes.set(item.id, index);
      if (item.kind === "thread" || item.kind === "watcher") {
        visible.add(item.conversation.id);
        navigation.push(item.id);
        focus.push(item.id);
      } else if (item.kind !== "section" || item.disclosure) {
        navigation.push(item.id);
        focus.push(item.id);
      }
    });
    return {
      focusOrder: focus,
      indexByIdentity: indexes,
      navigationOrder: navigation,
      visibleConversationIds: visible,
    };
  }, [items]);
  const virtualized = items.length >= WORK_INDEX_VIRTUALIZATION_THRESHOLD;
  const estimateSize = useCallback((index: number): number => {
    const item = items[index];
    if (item?.kind === "section") return WORK_SECTION_HEIGHT;
    if (item?.kind === "group") return WORK_GROUP_HEIGHT;
    if (item?.kind === "show-more") return WORK_SHOW_MORE_HEIGHT;
    if (item?.kind === "watcher") return WORK_WATCHER_ROW_HEIGHT;
    return compact ? WORK_ROW_COMPACT_HEIGHT : WORK_ROW_HEIGHT;
  }, [compact, items]);
  const { offsets, totalSize } = useMemo(() => {
    const nextOffsets: number[] = [];
    let total = 0;
    for (let index = 0; index < items.length; index += 1) {
      nextOffsets.push(total);
      total += estimateSize(index);
    }
    return { offsets: nextOffsets, totalSize: total };
  }, [estimateSize, items.length]);
  const [firstVisible, setFirstVisible] = useState(0);
  const [lastVisible, setLastVisible] = useState(() => visibleWorkRange(
    offsets,
    estimateSize,
    0,
    WORK_INDEX_INITIAL_HEIGHT,
  )[1]);
  const geometryRef = useRef({ estimateSize, offsets });
  const updateViewport = useCallback((): void => {
    const navigation = navigationRef.current;
    const stream = streamRef.current;
    if (!navigation || !stream) return;
    const [first, last] = visibleWorkRange(
      geometryRef.current.offsets,
      geometryRef.current.estimateSize,
      Math.max(0, navigation.scrollTop - stream.offsetTop),
      navigation.clientHeight || WORK_INDEX_INITIAL_HEIGHT,
    );
    setFirstVisible(first);
    setLastVisible(last);
  }, [navigationRef, streamRef]);
  useLayoutEffect(() => {
    geometryRef.current = { estimateSize, offsets };
    if (enabled && virtualized) updateViewport();
  }, [enabled, estimateSize, offsets, updateViewport, virtualized]);
  useLayoutEffect(() => {
    if (!enabled || !virtualized) return;
    const navigation = navigationRef.current;
    if (!navigation) return;
    const observer = new ResizeObserver(updateViewport);
    observer.observe(navigation);
    return () => observer.disconnect();
  }, [compact, enabled, items.length, navigationRef, updateViewport, virtualized]);
  const activeIndex = activeConversationId
    ? indexByIdentity.get(`thread:${activeConversationId}`)
      ?? indexByIdentity.get(`watcher:${activeConversationId}`)
      ?? -1
    : -1;
  const retainedTargetIndex = (retainedIdentity === null ? undefined : indexByIdentity.get(retainedIdentity)) ?? activeIndex;
  const renderedItems = useMemo(() => {
    let next: Array<{
      index: number;
      item: WorkIndexItem;
      start: number | undefined;
    }>;
    if (!virtualized) {
      next = items.map((item, index) => ({ item, index, start: undefined }));
    } else {
      const startIndex = Math.max(0, firstVisible - WORK_INDEX_OVERSCAN);
      const endIndex = Math.min(items.length, lastVisible + WORK_INDEX_OVERSCAN);
      next = [];
      for (let index = startIndex; index < endIndex; index += 1) {
        next.push({ item: items[index]!, index, start: offsets[index] ?? 0 });
      }
      if (
        retainedTargetIndex >= 0
        && (retainedTargetIndex < startIndex || retainedTargetIndex >= endIndex)
      ) {
        const retained = items[retainedTargetIndex];
        if (retained) {
          const entry = {
            item: retained,
            index: retainedTargetIndex,
            start: offsets[retainedTargetIndex] ?? 0,
          };
          if (retainedTargetIndex < startIndex) next.unshift(entry);
          else next.push(entry);
        }
      }
    }
    return next;
  }, [firstVisible, items, lastVisible, offsets, retainedTargetIndex, virtualized]);
  const renderedConversationIds = useMemo(() => {
    const ids = new Set<string>();
    for (const { item } of renderedItems) {
      if (item.kind === "thread" || item.kind === "watcher") {
        ids.add(item.conversation.id);
      }
    }
    return ids;
  }, [renderedItems]);
  const layoutKey = useMemo(
    () => (motionEnabled ? sidebarWorkLayoutKey(compact, items) : ""),
    [compact, items, motionEnabled],
  );
  useSidebarIndexMotion({
    containerRef: streamRef,
    enabled: motionEnabled,
    layoutKey,
  });
  const focusIdentity = useCallback((identity: string): boolean => {
    const itemIndex = indexByIdentity.get(identity);
    if (itemIndex === undefined) return false;
    if (virtualized) {
      setRetainedIdentity(identity);
      const navigation = navigationRef.current;
      const stream = streamRef.current;
      if (navigation && stream) {
        const itemStart = offsets[itemIndex] ?? 0;
        const itemEnd = itemStart + estimateSize(itemIndex);
        const height = navigation.clientHeight || WORK_INDEX_INITIAL_HEIGHT;
        const currentStart = Math.max(0, navigation.scrollTop - stream.offsetTop);
        const nextStart = itemStart < currentStart
          ? itemStart
          : itemEnd > currentStart + height
            ? Math.max(0, itemEnd - height)
            : currentStart;
        navigation.scrollTop = stream.offsetTop + nextStart;
        updateViewport();
      }
    }
    let attempts = 0;
    const focus = (): void => {
      const target = [...(
        navigationRef.current?.querySelectorAll<HTMLElement>("[data-work-focus-id]")
          ?? []
      )].find((candidate) => candidate.dataset.workFocusId === identity);
      if (target) {
        target.focus({ preventScroll: true });
        return;
      }
      if (attempts >= 8) return;
      attempts += 1;
      window.requestAnimationFrame(focus);
    };
    focus();
    return true;
  }, [estimateSize, indexByIdentity, navigationRef, offsets, streamRef, updateViewport, virtualized]);
  const retainFocusedItem = useCallback((identity: string): void => {
    setRetainedIdentity(identity);
  }, []);

  return {
    items,
    offsets,
    itemSize: estimateSize,
    totalSize,
    virtualized,
    renderedItems,
    renderedConversationIds,
    listedConversationIds: visibleConversationIds,
    focusOrder,
    navigationOrder,
    indexByIdentity,
    focusIdentity,
    retainFocusedItem,
    updateViewport,
  };
}
