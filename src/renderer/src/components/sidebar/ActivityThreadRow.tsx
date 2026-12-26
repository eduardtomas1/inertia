import { memo, type ReactNode } from "react";
import clsx from "clsx";
import { CircleCheck, Clock, Folder, GitBranch, RotateCcw } from "lucide-react";
import type { Conversation, ConversationShell, Project, WorkspaceRun } from "@shared/contracts";
import type { WatcherLinkView } from "@shared/watcher";
import { canOrganizeThread } from "../../../../shared/thread-organization";
import type { AppView } from "../../appView";
import { INTERFACE_LOCALE } from "../../lib/locale";
import { startChatDrag } from "../../utils/chatDrag";
import type { SidebarGroupDifferences } from "../../utils/sidebarGroups";
import { useWaitingText } from "../../utils/waitingRequests";
import {
  sidebarThreadView,
  type SidebarThreadStatus,
  type SidebarThreadView,
  type SidebarWorkSectionId,
} from "../../utils/sidebarModel";
import { watcherRowName } from "../../utils/watcherLinks";
import { ProjectName } from "../ProjectIcon";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { IconButton } from "../ui";
import { ProjectMark } from "./ProjectMark";
import { SidebarConversationMarks } from "./SidebarConversationMarks";
import { SidebarSubagentBadge, subagentsRunningLabel } from "./SidebarSubagentBadge";
import type { useThreadPreview } from "./useThreadPreview";
import { WorkRowTime as LiveWorkRowTime, WorkStatusDot as LiveWorkStatusDot, workDotKind } from "./WorkStatusDot";

const WorkStatusDot = memo(LiveWorkStatusDot);
const WorkRowTime = memo(LiveWorkRowTime);
const OWN_REQUESTS: readonly string[] = [];

export const statusLabels: Record<SidebarThreadStatus, string> = {
  working: "Working",
  waiting: "Waiting",
  approval: "Approval",
  input: "Input",
  failed: "Failed",
  limited: "Limited",
  completed: "Done",
  idle: "Idle",
};

export function workProjectLabel(project: Project | undefined): string {
  return project?.name ?? "Unknown project";
}

export function workRepositoryLabel(project: Project | undefined): string | null {
  if (!project?.repositoryRoot) return null;
  const relativeSegments = project.repositoryRelativePath && project.repositoryRelativePath !== "."
    ? project.repositoryRelativePath.split("/").filter(Boolean)
    : [];
  const pathSegments = project.path.split(/[\\/]/u).filter(Boolean);
  const tail = pathSegments.slice(pathSegments.length - relativeSegments.length - 1);
  const aligned = tail.length === relativeSegments.length + 1
    && tail.slice(1).join("/").toLocaleLowerCase() === relativeSegments.join("/").toLocaleLowerCase();
  const repositoryName = aligned
    ? tail[0]
    : project.repositoryRoot.split(/[\\/]/u).filter(Boolean).at(-1);
  if (!repositoryName) return null;
  if (relativeSegments.length > 0) {
    return `${repositoryName}/${(aligned ? tail.slice(1) : relativeSegments).join("/")}`;
  }
  return repositoryName.toLocaleLowerCase() !== project.name.toLocaleLowerCase()
    ? repositoryName
    : null;
}

export function rowUnread(model: Pick<SidebarThreadView, "unread">, conversation: Conversation, watcher: boolean): boolean {
  return model.unread && (!watcher || Boolean(conversation.markedUnreadAt));
}

export function rowRecedes(model: Pick<SidebarThreadView, "needsAttention">, active: boolean, unread: boolean): boolean {
  return !active && !unread && !model.needsAttention;
}

const ROW_SHOWS_PROJECT: SidebarGroupDifferences = { project: true, branch: false, provider: false };

export function rowDifferences(
  member: SidebarGroupDifferences | undefined,
  lookalike: Pick<SidebarGroupDifferences, "branch" | "provider"> | undefined,
): SidebarGroupDifferences {
  if (member) return member;
  return lookalike ? { project: true, ...lookalike } : ROW_SHOWS_PROJECT;
}

export interface ActivityRowContext {
  view: AppView;
  highlightedConversationId: string | null;
  activeConversationId: string | null;
  conversations: readonly Conversation[];
  threadViewsById: ReadonlyMap<string, SidebarThreadView>;
  projectById: ReadonlyMap<string, Project>;
  providerLabel: (conversation: Conversation) => string;
  lookalikes: ReadonlyMap<string, Pick<SidebarGroupDifferences, "branch" | "provider">>;
  delegatedRequests: ReadonlyMap<string, readonly string[]>;
  detachedConversationIds: ReadonlySet<string>;
  splitConversationIds: ReadonlySet<string>;
  runs: readonly WorkspaceRun[];
  topLevelWatchers: ReadonlyMap<string, WatcherLinkView>;
  runningSubagents: ReadonlyMap<string, number>;
  snoozeNow: number;
  conversationMenu: string | null;
  renaming: string | null;
  preview: ReturnType<typeof useThreadPreview>;
  renameForm: (conversation: Conversation) => ReactNode;
  conversationActions: (conversation: Conversation) => ReactNode;
  setMenuTrigger: (id: string, node: HTMLButtonElement | null) => void;
  openMenu: (conversation: Conversation, anchor: { x: number; y: number }, submenu?: "snooze") => void;
  activate: (conversation: Conversation) => void;
  settle: (conversation: Conversation) => void;
  reopen: (conversation: Conversation) => void;
  listDrag: boolean;
}

export function ActivityThreadRow({
  conversation,
  position,
  setSize,
  sectionId,
  memberDifferences,
  context,
}: {
  conversation: Conversation;
  position: number;
  setSize: number;
  sectionId: SidebarWorkSectionId;
  memberDifferences?: SidebarGroupDifferences;
  context: ActivityRowContext;
}): React.JSX.Element {
  const {
    view,
    preview,
    conversationMenu,
    detachedConversationIds,
    splitConversationIds,
  } = context;
  const model = context.threadViewsById.get(conversation.id)
    ?? sidebarThreadView(conversation, context.activeConversationId);
  const project = context.projectById.get(conversation.projectId);
  const isActive = context.highlightedConversationId === conversation.id && view === "workspace";
  const providerLabel = context.providerLabel(conversation);
  const projectLabel = workProjectLabel(project);
  const repositoryLabel = workRepositoryLabel(project);
  const chatFolder = project?.workspaceKind === "scratch";
  const isDetached = detachedConversationIds.has(conversation.id);
  const isSplit = splitConversationIds.has(conversation.id);
  const splitDrag = view === "workspace" && !isDetached;
  const menuOpen = conversationMenu === conversation.id;
  const canOrganize = canOrganizeThread(conversation, context.runs);
  const workingSince = model.run?.status === "running" ? model.run.startedAt : null;
  const watcherLink = context.topLevelWatchers.get(conversation.id);
  const unread = rowUnread(model, conversation, Boolean(watcherLink));
  const receded = rowRecedes(model, isActive, unread);
  const dot = workDotKind(model.status, unread);
  const asksYou = model.status === "approval" || model.status === "input";
  const delegated = context.delegatedRequests.get(conversation.id) ?? OWN_REQUESTS;
  const waitingOn = useWaitingText(delegated.length > 0 ? [conversation.id, ...delegated] : [conversation.id], asksYou);
  const shows = rowDifferences(memberDifferences, context.lookalikes.get(conversation.id));
  const branchLabel = conversation.branch ?? (conversation.worktreePath ? "Worktree" : null);
  const projectText = chatFolder ? "Chat folder" : projectLabel;
  const contextText = waitingOn ?? (shows.project ? projectText : null);
  const showsBranch = shows.branch && branchLabel !== null;
  const twoLines = contextText !== null || shows.provider || showsBranch;
  const completedUnread = model.status === "idle" && unread && !conversation.markedUnreadAt;
  const statusWord = completedUnread
    ? statusLabels.completed
    : model.status === "completed" && !unread ? "Completed" : statusLabels[model.status];
  const watcherParent = watcherLink?.watchedConversationId
    ? context.conversations.find(({ id }) => id === watcherLink.watchedConversationId)
    : undefined;
  const subagentCount = context.runningSubagents.get(conversation.id) ?? 0;
  const accessibleContext = [
    conversation.title,
    watcherLink
      ? `${watcherRowName(watcherLink.preset)}${watcherParent ? `, watching ${watcherParent.title}` : ""}`
      : null,
    providerLabel,
    projectLabel,
    repositoryLabel ? `Repository ${repositoryLabel}` : null,
    conversation.branch ? `Branch ${conversation.branch}` : conversation.worktreePath ? "Worktree" : null,
    statusWord,
    waitingOn,
    subagentCount > 0 ? subagentsRunningLabel(subagentCount) : null,
    conversation.snoozedUntil && Date.parse(conversation.snoozedUntil) > context.snoozeNow
      ? "Snoozed"
      : null,
    conversation.pinnedAt ? "Pinned" : null,
    conversation.group ? `Group ${conversation.group.name}` : null,
    isDetached ? "Open in a separate chat window" : null,
    isSplit ? "Open in split view" : null,
    unread ? conversation.markedUnreadAt ? "Unread" : "New completion" : null,
  ].filter((value): value is string => Boolean(value)).join(", ");
  const openMenuAt = (anchor: { x: number; y: number }, submenu?: "snooze"): void => {
    preview.close();
    context.openMenu(conversation, anchor, submenu);
  };
  return (
    <div
      className={clsx(
        "activity-thread",
        `status-${model.status}`,
        isActive && "is-active",
        receded && "is-receded",
        !twoLines && "is-single-line",
        isDetached && "is-detached",
        isSplit && "is-split",
        unread && "is-unread",
        menuOpen && "has-open-menu",
        canOrganize && "has-thread-inline-actions",
      )}
      role="listitem"
      aria-posinset={position}
      aria-setsize={setSize}
      data-sidebar-motion-id={`thread:${conversation.id}`}
      data-work-section={sectionId}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest("input")) return;
        event.preventDefault();
        openMenuAt({ x: event.clientX, y: event.clientY });
      }}
    >
      {context.renaming === conversation.id ? context.renameForm(conversation) : (
        <button
          type="button"
          ref={(node) => context.setMenuTrigger(conversation.id, node)}
          className="activity-thread-select"
          data-sidebar-nav
          data-work-focus-id={`thread:${conversation.id}`}
          aria-current={isActive ? "page" : undefined}
          aria-label={accessibleContext}
          aria-description={`${workingSince ? `Working since ${new Date(workingSince).toLocaleString(INTERFACE_LOCALE)}. ` : ""}Right-click or press Shift+F10 for thread actions.`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `conversation-actions-${conversation.id}` : undefined}
          aria-describedby={preview.conversationId === conversation.id ? preview.describedId : undefined}
          onPointerEnter={(event) => preview.enter(conversation.id, event.currentTarget)}
          onPointerLeave={preview.leave}
          onFocus={(event) => preview.enter(conversation.id, event.currentTarget)}
          onBlur={preview.leave}
          onPointerDown={conversation.archivedAt === null && (splitDrag || context.listDrag)
            ? (event) => startChatDrag(
                event,
                { conversationId: conversation.id, title: conversation.title, split: splitDrag, list: context.listDrag },
                preview.close,
              )
            : undefined}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            event.stopPropagation();
            const bounds = event.currentTarget.getBoundingClientRect();
            openMenuAt({ x: bounds.right, y: bounds.top });
          }}
          onClick={() => context.activate(conversation)}
        >
          <span className="activity-thread-topline">
            <span className="activity-thread-dot" aria-hidden="true">
              <WorkStatusDot
                conversationId={conversation.id}
                kind={dot}
                latestTurn={(conversation as Partial<ConversationShell>).latestTurn}
              />
            </span>
            <span className="activity-thread-title">{conversation.title}</span>
            {watcherLink && <span className="thread-watcher-mark" aria-hidden="true">Watcher</span>}
            <SidebarConversationMarks pinned={Boolean(conversation.pinnedAt)} detached={isDetached} split={isSplit} />
            <SidebarSubagentBadge count={subagentCount} />
            <WorkRowTime updatedAt={conversation.updatedAt} workingSince={workingSince} />
          </span>
          {twoLines && (
            <span className="activity-thread-context">
              <span className="activity-thread-mark" aria-hidden="true">
                {contextText !== null && shows.project && (
                  chatFolder ? <Folder size={14} /> : <ProjectMark project={project} size={14} />
                )}
              </span>
              {contextText !== null && (waitingOn === null && !chatFolder
                ? <ProjectName project={project} className="activity-thread-context-text">{projectText}</ProjectName>
                : <span className="activity-thread-context-text" data-waiting-on={waitingOn === null ? undefined : ""}>{contextText}</span>)}
              {shows.provider && (
                <span className="activity-thread-provider" aria-hidden="true">
                  <ProviderBrandIcon providerId={conversation.providerId} size={12} />
                </span>
              )}
              {showsBranch && (
                <span className="activity-thread-branch">
                  <GitBranch size={12} aria-hidden="true" />
                  <span>{branchLabel}</span>
                </span>
              )}
            </span>
          )}
        </button>
      )}
      {canOrganize && (
        <div className="thread-inline-actions" data-work-focus-owner={`thread-actions:${conversation.id}`}>
          <IconButton
            label="Snooze thread"
            aria-label={`Snooze ${conversation.title}`}
            className="thread-inline-snooze"
            onClick={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              openMenuAt({ x: bounds.right, y: bounds.bottom }, "snooze");
            }}
          >
            <Clock size={14} />
          </IconButton>
          <button
            type="button"
            className="thread-inline-settle"
            aria-label={`${conversation.settledAt ? "Reopen" : "Settle"} ${conversation.title}`}
            onClick={() => {
              preview.close();
              if (conversation.settledAt) context.reopen(conversation);
              else context.settle(conversation);
            }}
          >
            {conversation.settledAt ? <RotateCcw size={14} aria-hidden="true" /> : <CircleCheck size={14} aria-hidden="true" />}
            <span>{conversation.settledAt ? "Reopen" : "Settle"}</span>
          </button>
        </div>
      )}
      {menuOpen && context.conversationActions(conversation)}
    </div>
  );
}
