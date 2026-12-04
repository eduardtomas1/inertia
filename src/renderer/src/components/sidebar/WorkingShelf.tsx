import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import {
  isSidebarNavigationKey,
  nextSidebarNavigationIndex,
  type SidebarThreadView,
  type SidebarWorkSection,
} from "../../utils/sidebarModel";
import { WorkSectionHeading } from "./WorkIndexSection";
import "./working-shelf.css";

export function workingShelfThreads(
  section: SidebarWorkSection,
  expanded: boolean,
  highlightedConversationId: string | null,
): SidebarThreadView[] {
  if (expanded) return section.threads;
  return section.threads.filter(({ conversation }) => conversation.id === highlightedConversationId);
}

function moveShelfFocus(event: ReactKeyboardEvent<HTMLElement>): void {
  if (!isSidebarNavigationKey(event.key)) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target?.matches("input, textarea, select") || target?.isContentEditable) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-sidebar-nav]")];
  const owner = target?.closest<HTMLElement>("[data-sidebar-nav]") ?? null;
  const next = items[nextSidebarNavigationIndex(owner ? items.indexOf(owner) : -1, event.key, items.length)];
  if (!next) return;
  event.preventDefault();
  next.focus({ preventScroll: false });
}

export function WorkingShelf({
  section,
  expanded,
  highlightedConversationId,
  shelfRef,
  onToggle,
  renderThreads,
}: {
  section: SidebarWorkSection;
  expanded: boolean;
  highlightedConversationId: string | null;
  shelfRef: RefObject<HTMLElement | null>;
  onToggle: () => void;
  renderThreads: (threads: readonly SidebarThreadView[]) => ReactNode;
}): React.JSX.Element | null {
  if (section.threads.length === 0) return null;
  const visible = workingShelfThreads(section, expanded, highlightedConversationId);
  return (
    <section
      ref={shelfRef}
      className="sidebar-working-shelf"
      data-expanded={expanded ? "true" : "false"}
      aria-labelledby={`work-section-${section.id}`}
      onKeyDown={moveShelfFocus}
    >
      <WorkSectionHeading section={section} expanded={expanded} disclosure onToggle={onToggle} />
      {visible.length > 0 && (
        <div className="sidebar-working-shelf-list" role="list" aria-label="Working">
          {renderThreads(visible)}
        </div>
      )}
    </section>
  );
}
