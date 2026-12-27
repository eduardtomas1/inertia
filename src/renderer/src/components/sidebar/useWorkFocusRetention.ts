import {
  useEffect,
  useLayoutEffect,
  useRef,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";

import { COLLAPSIBLE_WORK_SECTIONS } from "../../hooks/useSidebarWorkIndex";
import { editableTarget } from "../../utils/editableTarget";
import {
  isSidebarNavigationKey,
  nextSidebarNavigationIndex,
  type SidebarWorkSectionId,
} from "../../utils/sidebarModel";
import type { SidebarWorkSection } from "../../utils/sidebarSections";

const FOCUS_OWNER = "[data-work-focus-id], [data-work-focus-owner]";
const CONVERSATION_IDENTITY_PREFIXES = ["thread-actions:", "thread:", "watcher:"] as const;
const SECTION_PREFIX = "section:";
const THREAD_ACTIONS_PREFIX = "thread-actions:";

function focusedConversationId(identity: string): string | null {
  const prefix = CONVERSATION_IDENTITY_PREFIXES.find((candidate) => identity.startsWith(candidate));
  return prefix ? identity.slice(prefix.length) : null;
}

export function workConversationIdentities(conversationId: string): readonly string[] {
  return [`thread:${conversationId}`, `watcher:${conversationId}`];
}

function sectionConversationIds(
  sections: readonly SidebarWorkSection[],
  identity: string,
): readonly string[] | null {
  if (!identity.startsWith(SECTION_PREFIX)) return null;
  const section = sections.find(({ id }) => id === identity.slice(SECTION_PREFIX.length));
  return section ? section.threads.map(({ conversation }) => conversation.id) : null;
}

export function useWorkFocusRetention({
  sidebarRef,
  sections,
  focusOrder,
  navigationOrder,
  indexByIdentity,
  focusIdentity,
  searchActive,
  expandedSections,
}: {
  sidebarRef: RefObject<HTMLElement | null>;
  sections: readonly SidebarWorkSection[];
  focusOrder: readonly string[];
  navigationOrder: readonly string[];
  indexByIdentity: ReadonlyMap<string, number>;
  focusIdentity: (identity: string) => boolean;
  searchActive: boolean;
  expandedSections: ReadonlySet<SidebarWorkSectionId>;
}): {
  onFocusCapture: (event: ReactFocusEvent<HTMLElement>) => void;
  onNavigationKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
} {
  const identityRef = useRef<string | null>(null);
  const indexRef = useRef<number | null>(null);
  const conversationIdsRef = useRef<readonly string[]>([]);

  useEffect(() => {
    const forgetUnownedFocus = (event: Event): void => {
      const target = event.target;
      const owner = target instanceof Element ? target.closest(FOCUS_OWNER) : null;
      if (owner && (sidebarRef.current?.contains(owner)
        || (owner instanceof HTMLElement && /^(?:thread-actions|group):/u.test(owner.dataset.workFocusOwner ?? "")))) return;
      identityRef.current = null;
      indexRef.current = null;
      conversationIdsRef.current = [];
    };
    document.addEventListener("focusin", forgetUnownedFocus);
    document.addEventListener("pointerdown", forgetUnownedFocus, true);
    return () => {
      document.removeEventListener("focusin", forgetUnownedFocus);
      document.removeEventListener("pointerdown", forgetUnownedFocus, true);
    };
  }, [sidebarRef]);

  useLayoutEffect(() => {
    const identity = identityRef.current;
    if (!identity) return;
    const sectionIds = sectionConversationIds(sections, identity);
    if (sectionIds?.length) conversationIdsRef.current = sectionIds;
    const currentIndex = focusOrder.indexOf(identity);
    if (currentIndex >= 0) indexRef.current = currentIndex;
    const activeElement = document.activeElement;
    if (
      identity.startsWith(THREAD_ACTIONS_PREFIX)
      && activeElement instanceof HTMLElement
      && activeElement.closest(".conversation-menu")
    ) return;
    if (
      activeElement instanceof HTMLElement
      && activeElement !== document.body
      && activeElement.isConnected
    ) return;
    const previousIndex = indexRef.current;
    const conversationId = focusedConversationId(identity);
    const conversationIds = conversationId ? [conversationId] : conversationIdsRef.current;
    const destinationThread = conversationIds
      .flatMap(workConversationIdentities)
      .find((candidate) => indexByIdentity.has(candidate));
    const destinationSection = conversationIds
      .map((id) => sections.find((section) => section.threads.some(({ conversation }) => conversation.id === id)))
      .find((section) => section !== undefined);
    const collapsedDestination = destinationSection
      && COLLAPSIBLE_WORK_SECTIONS.has(destinationSection.id)
      && !searchActive
      && !expandedSections.has(destinationSection.id)
      ? `${SECTION_PREFIX}${destinationSection.id}`
      : undefined;
    const itemIdentity = identity.startsWith(THREAD_ACTIONS_PREFIX)
      ? `thread:${identity.slice(THREAD_ACTIONS_PREFIX.length)}`
      : identity;
    const fallback = previousIndex === null
      ? undefined
      : focusOrder[Math.min(previousIndex, focusOrder.length - 1)];
    const target = indexByIdentity.has(itemIdentity)
      ? itemIdentity
      : destinationThread ?? collapsedDestination ?? fallback;
    if (target && focusIdentity(target)) {
      identityRef.current = target;
      const targetIndex = focusOrder.indexOf(target);
      indexRef.current = targetIndex >= 0 ? targetIndex : null;
      return;
    }
    sidebarRef.current
      ?.querySelector<HTMLElement>("[data-sidebar-focus-fallback]")
      ?.focus({ preventScroll: true });
    identityRef.current = null;
    indexRef.current = null;
  }, [expandedSections, focusIdentity, focusOrder, indexByIdentity, searchActive, sections, sidebarRef]);

  return {
    onFocusCapture: (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const owner = target?.closest<HTMLElement>(FOCUS_OWNER);
      const identity = owner?.dataset.workFocusId ?? owner?.dataset.workFocusOwner ?? null;
      identityRef.current = identity;
      if (!identity) {
        indexRef.current = null;
        conversationIdsRef.current = [];
        return;
      }
      const conversationId = focusedConversationId(identity);
      conversationIdsRef.current = conversationId
        ? [conversationId]
        : sectionConversationIds(sections, identity) ?? [];
      const index = focusOrder.indexOf(identity);
      indexRef.current = index >= 0 ? index : null;
    },
    onNavigationKeyDown: (event) => {
      if (!isSidebarNavigationKey(event.key)) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (editableTarget(target)) return;
      const identity = target?.closest<HTMLElement>("[data-work-focus-id]")?.dataset.workFocusId;
      const nextIndex = nextSidebarNavigationIndex(
        identity ? navigationOrder.indexOf(identity) : -1,
        event.key,
        navigationOrder.length,
      );
      const nextIdentity = navigationOrder[nextIndex];
      if (!nextIdentity) return;
      event.preventDefault();
      focusIdentity(nextIdentity);
      identityRef.current = nextIdentity;
      indexRef.current = nextIndex;
    },
  };
}
