import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { Conversation, Project, WorkspaceRun } from "@shared/contracts";
import { conversationGroupName } from "@shared/conversation-groups";

import type { SidebarGroupDrag } from "../../hooks/useSidebarGroupDrag";
import type { WorkGroupMember, WorkIndexItem } from "../../hooks/useSidebarWorkIndex";
import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { failedFloatingMenu } from "../surfaceFailure";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { editableTarget } from "../../utils/editableTarget";
import { isOpenWorkSection, type SidebarGroupBlock } from "../../utils/sidebarGroups";
import { mostUrgentSignal } from "../../utils/sidebarModel";
import { useSidebarRequest, type SidebarRequest } from "../../utils/sidebarRequests";
import { stepSelection } from "./selectionActions";
import type { SidebarGroupActions } from "./SidebarGroupActions";
import { loadGroupActions } from "./threadActionLoader";
import { WorkGroupHeading } from "./WorkGroupHeading";

const GROUP_MENU_PREFIX = "group:";

type GroupItem = Extract<WorkIndexItem, { kind: "group" }>;

interface WorkGroupHeadingsInput {
  actions: SidebarGroupActions | null;
  online: boolean;
  hidden: boolean;
  menu: string | null;
  menuAnchor: { x: number; y: number } | undefined;
  openMenu: (menu: string, anchor: { x: number; y: number }) => void;
  dismissMenu: (reason: "selection" | "context-change") => void;
  setMenuTrigger: (menu: string, node: HTMLButtonElement | null) => void;
  setMenuPopover: (menu: string, node: HTMLDivElement | null) => void;
  conversations: readonly Conversation[];
  projects: readonly Project[];
  runs: readonly WorkspaceRun[];
  now: number;
  items: readonly WorkIndexItem[];
  renderedItems: readonly { item: WorkIndexItem }[];
  activeConversationId: string | null;
  selectedIds: ReadonlySet<string>;
  drag: Pick<SidebarGroupDrag, "held" | "liftedConversationId" | "movingConversationIds" | "preview">;
  focusWorkIdentity: (identity: string) => void;
  toggleGroup: (key: string) => void;
  revealGroupOf: (conversationId: string) => boolean;
}

interface WorkGroupHeadings {
  heading: (item: GroupItem) => React.JSX.Element;
  member: (member: WorkGroupMember, tail: boolean, row: React.JSX.Element) => React.JSX.Element;
  siblings: (conversation: Conversation) => readonly Conversation[] | undefined;
}

export function isWorkGroupMenu(menu: string | null): boolean {
  return menu?.startsWith(GROUP_MENU_PREFIX) === true;
}

export function useWorkGroupHeadings({
  actions,
  online,
  hidden,
  menu,
  menuAnchor,
  openMenu,
  dismissMenu,
  setMenuTrigger,
  setMenuPopover,
  conversations,
  projects,
  runs,
  now,
  items,
  renderedItems,
  activeConversationId,
  selectedIds,
  drag,
  focusWorkIdentity,
  toggleGroup,
  revealGroupOf,
}: WorkGroupHeadingsInput): WorkGroupHeadings {
  const openKey = menu !== null && isWorkGroupMenu(menu) ? menu.slice(GROUP_MENU_PREFIX.length) : null;
  const GroupActionsMenu = useLoadedSurface(loadGroupActions, openKey !== null, failedFloatingMenu("The group menu"));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [naming, setNaming] = useState<{ groupId: string; conversationId: string } | null>(null);
  const refocusRef = useRef<string | null>(null);
  const blocks = useMemo(() => items.flatMap((item) => (item.kind === "group" ? [item.block] : [])), [items]);
  const siblings = useMemo(() => {
    const listed = new Map<string, readonly Conversation[]>();
    for (const { members } of blocks) {
      const conversations = members.map(({ conversation }) => conversation);
      for (const { id } of conversations) listed.set(id, conversations);
    }
    return listed;
  }, [blocks]);
  const totals = useMemo(() => {
    const counts = new Map<string, number>();
    const count = (groupId: string | undefined, step: number): void => {
      if (groupId) counts.set(groupId, (counts.get(groupId) ?? 0) + step);
    };
    for (const { archivedAt, group } of conversations) {
      if (archivedAt === null) count(group?.id, 1);
    }
    if (drag.held || !drag.preview) return counts;
    const { conversationIds, group: target } = drag.preview;
    const moving = new Set(conversationIds);
    for (const { id, group } of conversations) {
      if (!moving.has(id)) continue;
      count(group?.id, -1);
      count(target?.id, 1);
    }
    return counts;
  }, [conversations, drag.held, drag.preview]);
  useNativePreviewSuspension(openKey !== null);
  useEffect(() => actions?.subscribe((event) => {
    if (event.kind === "started") setNaming({ groupId: event.groupId, conversationId: event.conversationId });
    if (event.kind === "start-failed") setNaming((current) => (current?.groupId === event.groupId ? null : current));
  }), [actions]);

  useLayoutEffect(() => {
    const rendered = (key: string): boolean => renderedItems.some(({ item }) => item.id === `group:${key}`);
    if (openKey && !rendered(openKey)) dismissMenu("context-change");
    if (renaming && !rendered(renaming)) setRenaming(null);
  }, [dismissMenu, openKey, renaming, renderedItems]);
  useLayoutEffect(() => {
    if (!naming) return;
    const named = conversations.find(({ id }) => id === naming.conversationId);
    if (named && named.group?.id !== naming.groupId) return;
    const block = blocks.find(({ members }) => members.some(({ conversation }) => conversation.id === naming.conversationId));
    if (!block && !hidden && revealGroupOf(naming.conversationId)) return;
    setNaming(null);
    if (!block || hidden) return;
    setDraft(block.group.name);
    setRenaming(block.key);
    focusWorkIdentity(`group:${block.key}`);
  }, [blocks, conversations, focusWorkIdentity, hidden, naming, revealGroupOf]);
  useLayoutEffect(() => {
    const key = refocusRef.current;
    if (renaming || !key) return;
    refocusRef.current = null;
    focusWorkIdentity(`group:${key}`);
  }, [focusWorkIdentity, renaming]);

  const groupRequested = useRef<(request: Extract<SidebarRequest, { conversationId: string }>) => void>(() => undefined);
  groupRequested.current = ({ kind, conversationId, currentGroupId }) => {
    const conversation = conversations.find(({ id }) => id === conversationId);
    if (!conversation || (conversation.group?.id ?? null) !== currentGroupId) return;
    if (kind === "create-group") actions?.start(conversation);
    else setNaming({ groupId: currentGroupId, conversationId });
  };
  const takeGroupRequest = useMemo<typeof groupRequested.current | null>(() => (
    actions && online ? (request) => groupRequested.current(request) : null
  ), [actions, online]);
  useSidebarRequest("create-group", takeGroupRequest);
  useSidebarRequest("rename-group", takeGroupRequest);
  const endRename = (block: SidebarGroupBlock, save: boolean, refocus: boolean): void => {
    const name = conversationGroupName(draft);
    if (save && name && name !== block.group.name) actions?.rename(block.group, name);
    if (refocus) refocusRef.current = block.key;
    setRenaming(null);
  };
  const renameForm = (block: SidebarGroupBlock): React.JSX.Element => (
    <form
      className="work-group-rename"
      onSubmit={(event) => {
        event.preventDefault();
        endRename(block, true, true);
      }}
    >
      <input
        value={draft}
        maxLength={80}
        autoFocus
        data-work-focus-id={`group:${block.key}`}
        aria-label={`Rename group ${block.group.name}`}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          if (!document.hasFocus() || document.activeElement === event.currentTarget) return;
          endRename(block, true, false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          endRename(block, false, true);
        }}
      />
    </form>
  );
  const actionsMenu = (block: SidebarGroupBlock): React.JSX.Element | null => {
    if (!GroupActionsMenu || !actions) return null;
    return (
      <GroupActionsMenu
        anchor={menuAnchor}
        block={block}
        conversations={conversations}
        projects={projects}
        runs={runs}
        now={now}
        online={online}
        actions={actions}
        onOpenBrief={() => {
          const first = block.members[0]?.conversation;
          if (!first) return;
          actions.openBrief({ groupId: block.group.id, conversationId: first.id, projectId: first.projectId },
            () => focusWorkIdentity(`group:${block.key}`));
        }}
        onStartRename={() => {
          setDraft(block.group.name);
          setRenaming(block.key);
        }}
        onDismiss={dismissMenu}
        onSetPopover={(node) => setMenuPopover(`${GROUP_MENU_PREFIX}${block.key}`, node)}
      />
    );
  };
  const moveMember = (event: React.KeyboardEvent<HTMLDivElement>, block: SidebarGroupBlock): void => {
    if (!actions || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (editableTarget(event.target)) return;
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : null;
    const focused = (event.target as HTMLElement).closest<HTMLElement>("[data-work-focus-id]")?.dataset.workFocusId;
    const moving = block.members.find(({ conversation }) => `thread:${conversation.id}` === focused)?.conversation;
    if (step === null || !moving) return;
    event.preventDefault();
    event.stopPropagation();
    const members = block.members.map(({ conversation }) => conversation);
    if (selectedIds.size > 1 && selectedIds.has(moving.id)) stepSelection(actions, members, selectedIds, step);
    else actions.move(moving, step, members);
  };
  const activeThreadId = items.flatMap((item) => (
    item.kind === "watcher" && item.conversation.id === activeConversationId ? [item.parentId] : []
  ))[0] ?? activeConversationId;
  const heldActive = drag.held && activeConversationId !== null && drag.movingConversationIds.has(activeConversationId)
    ? conversations.find(({ id }) => id === activeConversationId)
    : undefined;
  const holdsActive = (block: SidebarGroupBlock): boolean => (heldActive
    ? isOpenWorkSection(block.sectionId) && block.group.id === heldActive.group?.id
    : block.members.some(({ conversation }) => conversation.id === activeThreadId));

  return {
    heading: ({ block, count, expanded }) => {
      const menuKey = `${GROUP_MENU_PREFIX}${block.key}`;
      return (
        <WorkGroupHeading
          block={block}
          listed={count}
          total={totals.get(block.group.id) ?? 0}
          expanded={expanded}
          active={holdsActive(block)}
          dropTarget={!expanded && drag.liftedConversationId !== null && drag.preview?.group?.id === block.group.id}
          urgentStatus={mostUrgentSignal(block.members)}
          menuOpen={openKey === block.key}
          menu={openKey === block.key ? actionsMenu(block) : null}
          rename={renaming === block.key ? renameForm(block) : null}
          setMenuTrigger={(node) => setMenuTrigger(menuKey, node)}
          onToggle={() => {
            dismissMenu("context-change");
            toggleGroup(block.key);
          }}
          onOpenMenu={actions ? (anchor) => openMenu(menuKey, anchor) : undefined}
        />
      );
    },
    member: (member, tail, row) => (
      <div
        className={clsx(
          "work-group-member",
          member.last && "is-last",
          tail && "is-tail",
          holdsActive(member.block) && "is-active-group",
        )}
        role="presentation"
        onKeyDown={(event) => moveMember(event, member.block)}
      >
        {row}
      </div>
    ),
    siblings: (conversation) => siblings.get(conversation.id),
  };
}
