import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import clsx from "clsx";
import type { Conversation } from "@shared/contracts";
import type { WatcherLinkView } from "@shared/watcher";

import {
  WORK_ROW_COMPACT_HEIGHT,
  WORK_ROW_HEIGHT,
  type PaginatedWorkSectionId,
  type WorkGroupMember,
  type WorkIndexItem,
} from "../../hooks/useSidebarWorkIndex";
import type { SidebarGroupDrag } from "../../hooks/useSidebarGroupDrag";
import type { SidebarWorkSectionId } from "../../utils/sidebarModel";
import { LoadingMark } from "../ui";
import { ActivityThreadRow, delegatedRequestIds, type ActivityRowContext } from "./ActivityThreadRow";
import { WatcherWorkRow } from "./WatcherWorkRow";
import { WorkSectionHeading, WorkShowMore } from "./WorkIndexSection";

const ROW_GAP = 2;

export interface WorkListGroups {
  heading: (item: Extract<WorkIndexItem, { kind: "group" }>) => React.JSX.Element;
  member: (member: WorkGroupMember, tail: boolean, row: React.JSX.Element) => React.JSX.Element;
}

export function SidebarWorkList({
  loaded,
  compact,
  navigationRef,
  streamRef,
  virtualized,
  totalSize,
  renderedItems,
  setSize,
  empty,
  trailing,
  rowContext,
  watcherLinks,
  groups,
  drag,
  announcement,
  onKeyDown,
  onScroll,
  onRetainFocus,
  onShowMore,
  onToggleSection,
}: {
  loaded: boolean;
  compact: boolean;
  navigationRef: RefObject<HTMLDivElement | null>;
  streamRef: RefObject<HTMLDivElement | null>;
  virtualized: boolean;
  totalSize: number;
  renderedItems: readonly { item: WorkIndexItem; index: number; start: number | undefined }[];
  setSize: number;
  empty: ReactNode;
  trailing: ReactNode;
  rowContext: ActivityRowContext;
  watcherLinks: readonly WatcherLinkView[] | undefined;
  groups: WorkListGroups;
  drag: Pick<SidebarGroupDrag, "liftedConversationId" | "liftRef" | "liftMember" | "movingConversationIds" | "preview" | "refusal">;
  announcement: string;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onScroll: () => void;
  onRetainFocus: (identity: string) => void;
  onShowMore: (sectionId: PaginatedWorkSectionId) => void;
  onToggleSection: (sectionId: SidebarWorkSectionId) => void;
}): React.JSX.Element {
  const rowHeight = compact ? WORK_ROW_COMPACT_HEIGHT : WORK_ROW_HEIGHT;
  const { view, threadViewsById, conversationMenu } = rowContext;
  const lifted = drag.liftedConversationId
    ? threadViewsById.get(drag.liftedConversationId)?.conversation
    : undefined;

  const carriedBeside = lifted ? drag.movingConversationIds.size - 1 : 0;
  const dragNote = drag.refusal ?? (carriedBeside > 0 ? `And ${carriedBeside} more` : undefined);

  const watcherRow = (watcher: Conversation, parentId: string, position: number): React.JSX.Element => {
    const menuOpen = conversationMenu === watcher.id;
    return (
      <WatcherWorkRow
        conversation={watcher}
        parentTitle={threadViewsById.get(parentId)?.conversation.title ?? "this chat"}
        link={watcherLinks?.find(({ watcherConversationId }) => watcherConversationId === watcher.id)}
        position={position}
        setSize={setSize}
        active={rowContext.highlightedConversationId === watcher.id && view === "workspace"}
        model={threadViewsById.get(watcher.id)}
        waiting={rowContext.waiting}
        delegated={delegatedRequestIds(rowContext, watcher.id)}
        draggable={view === "workspace"
          && !rowContext.detachedConversationIds.has(watcher.id)
          && watcher.archivedAt === null}
        menuOpen={menuOpen}
        menu={menuOpen ? rowContext.conversationActions(watcher) : null}
        renameForm={rowContext.renaming === watcher.id ? rowContext.renameForm(watcher) : null}
        actions={rowContext.actions}
      />
    );
  };

  const renderItem = (item: WorkIndexItem): React.JSX.Element => {
    if (item.kind === "thread") {
      const row = item.lifted
        ? <div className="work-drag-gap" data-work-drag-gap="" style={{ height: rowHeight - ROW_GAP }} />
        : (
          <ActivityThreadRow
            conversation={item.conversation}
            position={item.position}
            setSize={setSize}
            sectionId={item.sectionId}
            groupBranchesDiffer={item.member?.block.branchesDiffer}
            context={rowContext}
          />
        );
      return item.member ? groups.member(item.member, false, row) : row;
    }
    if (item.kind === "watcher") {
      const row = watcherRow(item.conversation, item.parentId, item.position);
      return item.member ? groups.member(item.member, true, row) : row;
    }
    if (item.kind === "group") return groups.heading(item);
    if (item.kind === "show-more") {
      return <WorkShowMore id={item.id} remaining={item.remaining} onShowMore={() => onShowMore(item.sectionId)} />;
    }
    return (
      <WorkSectionHeading
        section={item.section}
        count={item.count}
        expanded={item.expanded}
        disclosure={item.disclosure}
        onToggle={() => onToggleSection(item.section.id)}
      />
    );
  };

  return (
    <>
      <div
        className="project-list"
        ref={navigationRef}
        onKeyDown={onKeyDown}
        onScroll={onScroll}
        role="list"
        aria-label="Work"
        data-group-write={drag.preview && !drag.liftedConversationId ? "pending" : undefined}
      >
        {!loaded && <div className="sidebar-loading"><LoadingMark label="Loading projects" /></div>}
        {loaded && (
          <div
            ref={streamRef}
            className={clsx("activity-thread-stream", virtualized && "is-virtualized")}
            data-work-index-virtualized={virtualized ? "true" : "false"}
            style={virtualized ? { height: `${totalSize}px` } : undefined}
          >
            {empty}
            {renderedItems.map(({ item, index, start }) => (virtualized ? (
              <div
                className="work-index-virtual-item"
                key={item.id}
                style={{ transform: `translateY(${start ?? index * rowHeight}px)` }}
                onFocusCapture={() => onRetainFocus(item.id)}
              >
                {renderItem(item)}
              </div>
            ) : (
              <div className="work-index-static-item" key={item.id}>
                {renderItem(item)}
              </div>
            )))}
          </div>
        )}
        {loaded && trailing}
      </div>
      <p className="visually-hidden" role="status" data-sidebar-selection-status="">{drag.refusal ?? announcement}</p>
      {lifted && (
        <div ref={drag.liftRef} className="work-drag-lift" aria-hidden="true" inert>
          <div className={clsx("work-drag-lift-row", drag.liftMember && "is-member")}>
            <ActivityThreadRow
              conversation={lifted}
              position={1}
              setSize={1}
              sectionId="idle"
              dragNote={dragNote}
              context={rowContext}
            />
          </div>
        </div>
      )}
    </>
  );
}
