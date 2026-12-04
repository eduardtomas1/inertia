import { ChevronRight } from "lucide-react";
import type { SidebarWorkSection } from "../../utils/sidebarModel";

export function WorkSectionHeading({
  section,
  expanded,
  disclosure,
  onToggle,
}: {
  section: SidebarWorkSection;
  expanded: boolean;
  disclosure: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const count = section.totalCount ?? section.threads.length;
  return (
    <div className={`work-thread-section is-${section.id}`} role="presentation">
      {disclosure ? (
        <h2 id={`work-section-${section.id}`}>
          <button
            type="button"
            className="work-thread-section-toggle"
            data-sidebar-nav
            data-work-focus-id={`section:${section.id}`}
            aria-expanded={expanded}
            aria-label={section.id.startsWith("no-project-") ? `${section.label} ${section.threads.length}, No project` : undefined}
            onClick={onToggle}
          >
            <span>{section.label}</span>
            <ChevronRight size={14} aria-hidden="true" />
            <span>{section.threads.length}</span>
          </button>
        </h2>
      ) : (
        <h2 id={`work-section-${section.id}`}>
          <span>{section.label}</span><span>{count}</span>
        </h2>
      )}
    </div>
  );
}

export function WorkShowMore({
  id,
  remaining,
  onShowMore,
}: {
  id: string;
  remaining: number;
  onShowMore: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="activity-show-more"
      data-sidebar-nav
      data-work-focus-id={id}
      onClick={onShowMore}
    >
      Show more <span>{remaining} older</span>
    </button>
  );
}
