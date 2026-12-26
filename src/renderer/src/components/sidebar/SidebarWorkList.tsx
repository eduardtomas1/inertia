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
import { startChatDrag } from "../../utils/chatDrag";
import { LoadingMark } from "../ui";
import { ActivityThreadRow, statusLabels, type ActivityRowContext } from "./ActivityThreadRow";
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
  rowContext,
  watcherLinks,
  groups,
  drag,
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
  rowContext: ActivityRowContext;
  watcherLinks: readonly WatcherLinkView[] | undefined;
  groups: WorkListGroups;
  drag: Pick<SidebarGroupDrag, "liftedConversationId" | "liftRef" | "liftMember" | "preview">;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onScroll: () => void;
  onRetainFocus: (identity: string) => void;
  onShowMore: (sectionId: PaginatedWorkSectionId) => void;
  onToggleSection: (sectionId: SidebarWorkSectionId) => void;
}): React.JSX.Element {
  const rowHeight = compact ? WORK_ROW_COMPACT_HEIGHT : WORK_ROW_HEIGHT;
  const { view, threadViewsById, conversationMenu, preview } = rowContext;
  const lifted = drag.liftedConversationId
    ? threadViewsById.get(drag.liftedConversationId)?.conversation
    : undefined;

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
        statusLabel={statusLabels[threadViewsById.get(watcher.id)?.status ?? "idle"]}
        menu={{
          open: menuOpen,
          actions: menuOpen ? rowContext.conversationActions(watcher) : null,
          renameForm: rowContext.renaming === watcher.id ? rowContext.renameForm(watcher) : null,
          triggerRef: (node) => rowContext.setMenuTrigger(watcher.id, node),
          onOpen: (anchor) => {
            preview.close();
            rowContext.openMenu(watcher, anchor);
          },
          onPointerDown: view === "workspace"
            && !rowContext.detachedConversationIds.has(watcher.id)
            && watcher.archivedAt === null
            ? (event) => startChatDrag(event, { conversationId: watcher.id, title: watcher.title }, preview.close)
            : undefined,
        }}
        onActivate={rowContext.activate}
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
            memberDifferences={item.member?.block.differs}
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
      </div>
      {lifted && (
        <div ref={drag.liftRef} className="work-drag-lift" aria-hidden="true" inert>
          <div className={clsx("work-drag-lift-row", drag.liftMember && "is-member")}>
            <ActivityThreadRow
              conversation={lifted}
              position={1}
              setSize={1}
              sectionId="idle"
              context={rowContext}
            />
          </div>
        </div>
      )}
    </>
  );
}
