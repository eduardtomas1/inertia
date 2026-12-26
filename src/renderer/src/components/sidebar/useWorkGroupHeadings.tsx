import { useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { Conversation, Project, WorkspaceRun } from "@shared/contracts";
import {
  conversationGroupName,
  conversationGroupNameFromTitle,
  sameConversationGroupName,
  type ConversationGroup,
} from "@shared/conversation-groups";

import type { SidebarGroupDrag } from "../../hooks/useSidebarGroupDrag";
import type { WorkGroupMember, WorkIndexItem } from "../../hooks/useSidebarWorkIndex";
import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import {
  groupUrgentStatus,
  isOpenWorkSection,
  listedGroups,
  type SidebarGroupBlock,
} from "../../utils/sidebarGroups";
import { useWhatsNewAction } from "../../utils/whatsNew";
import type { ConversationGroupMenu } from "../ConversationActionsMenu";
import type { SidebarGroupActions } from "./SidebarGroupActions";
import type { SidebarProps } from "./SidebarProps";
import { toggleSidebarGroup } from "./sidebarGroupToggles";
import { loadGroupActions } from "./threadActionLoader";
import { WorkGroupHeading } from "./WorkGroupHeading";

const GROUP_MENU_PREFIX = "group:";

type GroupItem = Extract<WorkIndexItem, { kind: "group" }>;

interface WorkGroupHeadingsInput {
  actions: SidebarGroupActions | null;
  online: boolean;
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
  drag: Pick<SidebarGroupDrag, "liftedConversationId" | "preview">;
  focusWorkIdentity: (identity: string) => void;
  organize: Pick<
    SidebarProps,
    "onPinConversation" | "onSettleConversation" | "onRestoreConversation" | "onSnoozeConversation"
  >;
}

interface WorkGroupHeadings {
  heading: (item: GroupItem) => React.JSX.Element;
  member: (member: WorkGroupMember, tail: boolean, row: React.JSX.Element) => React.JSX.Element;
  chatMenu: (conversation: Conversation) => ConversationGroupMenu | undefined;
}

export function isWorkGroupMenu(menu: string | null): boolean {
  return menu?.startsWith(GROUP_MENU_PREFIX) === true;
}

export function useWorkGroupHeadings({
  actions,
  online,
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
  drag,
  focusWorkIdentity,
  organize,
}: WorkGroupHeadingsInput): WorkGroupHeadings {
  const openKey = menu !== null && isWorkGroupMenu(menu) ? menu.slice(GROUP_MENU_PREFIX.length) : null;
  const GroupActionsMenu = useLoadedSurface(loadGroupActions, openKey !== null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [newGroupId, setNewGroupId] = useState<string | null>(null);
  const refocusRef = useRef<string | null>(null);
  const blocks = useMemo(() => items.flatMap((item) => (item.kind === "group" ? [item.block] : [])), [items]);

  useLayoutEffect(() => {
    const rendered = (key: string): boolean => renderedItems.some(({ item }) => item.id === `group:${key}`);
    if (openKey && !rendered(openKey)) dismissMenu("context-change");
    if (renaming && !rendered(renaming)) setRenaming(null);
  }, [dismissMenu, openKey, renaming, renderedItems]);
  useLayoutEffect(() => {
    if (!newGroupId) return;
    const block = blocks.find(({ group }) => group.id === newGroupId);
    if (!block) return;
    setNewGroupId(null);
    setDraft(block.group.name);
    setRenaming(block.key);
    focusWorkIdentity(`group:${block.key}`);
  }, [blocks, focusWorkIdentity, newGroupId]);
  useLayoutEffect(() => {
    const key = refocusRef.current;
    if (renaming || !key) return;
    refocusRef.current = null;
    focusWorkIdentity(`group:${key}`);
  }, [focusWorkIdentity, renaming]);

  const join = (conversation: Conversation, group: ConversationGroup | null): void => {
    void actions?.set(conversation, group).catch(() => undefined);
  };
  const startGroup = (conversation: Conversation): void => {
    const id = crypto.randomUUID();
    setNewGroupId(id);
    join(conversation, { id, name: conversationGroupNameFromTitle(conversation.title) });
  };
  const starter = useMemo(() => {
    if (!actions || !online) return null;
    const loose = items.flatMap((item) => (
      item.kind === "thread" && !item.conversation.group && isOpenWorkSection(item.sectionId)
        ? [item.conversation]
        : []
    ));
    return loose.find(({ id }) => id === activeConversationId) ?? loose[0] ?? null;
  }, [actions, activeConversationId, items, online]);
  const startRef = useRef<() => void>(() => undefined);
  startRef.current = () => {
    if (starter) startGroup(starter);
  };
  const starterId = starter?.id ?? null;
  useWhatsNewAction("create-group", useMemo(() => (starterId ? () => startRef.current() : null), [starterId]));
  const endRename = (block: SidebarGroupBlock, save: boolean, refocus: boolean): void => {
    const name = conversationGroupName(draft);
    if (save && name && name !== block.group.name) {
      const existing = block.members.length === 1
        ? listedGroups(conversations).find((group) => (
            group.id !== block.group.id && group.open && sameConversationGroupName(group.name, name)
          ))
        : undefined;
      if (existing) join(block.members[0]!.conversation, { id: existing.id, name: existing.name });
      else actions?.rename(block.group, name);
    }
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
    const memberProjects = [...new Set(block.members.map(({ conversation }) => conversation.projectId))]
      .flatMap((projectId) => projects.filter(({ id }) => id === projectId));
    return (
      <GroupActionsMenu
        anchor={menuAnchor}
        block={block}
        projects={memberProjects}
        runs={runs}
        now={now}
        canCreate={online}
        actions={{
          newChat: (project) => actions.createChat(project, block.group),
          pin: (members, pinned) => members
            .filter(({ pinnedAt }) => Boolean(pinnedAt) !== pinned)
            .forEach((conversation) => organize.onPinConversation(conversation, pinned)),
          settle: (members) => members.forEach((conversation) => organize.onSettleConversation(conversation)),
          reopen: (members) => members.forEach((conversation) => organize.onRestoreConversation(conversation)),
          snooze: (members, until) => members
            .forEach((conversation) => organize.onSnoozeConversation(conversation, until)),
          startRename: () => {
            setDraft(block.group.name);
            setRenaming(block.key);
          },
          ungroup: () => actions.dissolve(block.group),
        }}
        onDismiss={dismissMenu}
        onSetPopover={(node) => setMenuPopover(`${GROUP_MENU_PREFIX}${block.key}`, node)}
      />
    );
  };
  const holdsActive = (block: SidebarGroupBlock): boolean => activeConversationId !== null
    && block.members.some(({ conversation }) => conversation.id === activeConversationId);

  return {
    heading: ({ block, expanded }) => {
      const menuKey = `${GROUP_MENU_PREFIX}${block.key}`;
      return (
        <WorkGroupHeading
          block={block}
          expanded={expanded}
          active={holdsActive(block)}
          dropTarget={!expanded && drag.liftedConversationId !== null && drag.preview?.group?.id === block.group.id}
          urgentStatus={groupUrgentStatus(block.members)}
          menuOpen={openKey === block.key}
          menu={openKey === block.key ? actionsMenu(block) : null}
          rename={renaming === block.key ? renameForm(block) : null}
          setMenuTrigger={(node) => setMenuTrigger(menuKey, node)}
          onToggle={() => {
            dismissMenu("context-change");
            toggleSidebarGroup(block.key);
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
          !member.block.differs.project && "hides-project",
          !member.block.differs.branch && "hides-branch",
          !member.block.differs.provider && "hides-provider",
        )}
        role="presentation"
      >
        {row}
      </div>
    ),
    chatMenu: (conversation) => (actions ? {
      groups: listedGroups(conversations).filter(({ id, open }) => open && id !== conversation.group?.id),
      onJoin: ({ id, name }) => join(conversation, { id, name }),
      onNew: () => startGroup(conversation),
      onLeave: () => join(conversation, null),
    } : undefined),
  };
}
