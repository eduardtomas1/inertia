import { ChevronRight } from "lucide-react";
import type { SidebarWorkSection } from "../../utils/sidebarSections";

export function WorkSectionHeading({
  section,
  count,
  expanded,
  disclosure,
  onToggle,
}: {
  section: Pick<SidebarWorkSection, "id" | "label">;
  count: number;
  expanded: boolean;
  disclosure: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const label = (
    <>
      <span>{section.label}</span>
      <span className="work-thread-section-count">{count}</span>
    </>
  );
  return (
    <div className="work-thread-section" role="presentation" data-work-section-heading={section.id}>
      <h2 id={`work-section-${section.id}`}>
        {disclosure ? (
          <button
            type="button"
            className="work-thread-section-toggle"
            data-sidebar-nav
            data-work-focus-id={`section:${section.id}`}
            aria-expanded={expanded}
            onClick={onToggle}
          >
            {label}
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        ) : label}
      </h2>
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
