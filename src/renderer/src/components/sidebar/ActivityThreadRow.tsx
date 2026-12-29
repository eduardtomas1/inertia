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
import type { PendingInteractionSource } from "../../utils/pendingInteractionStore";
import { chatCount, type SelectionModifiers } from "../../utils/sidebarSelection";
import { useWaitingText } from "../../utils/waitingRequests";
import {
  asksYou,
  needsYou,
  pullRequestAlertText,
  sidebarThreadView,
  workSignal,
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
import { WorkRowTime as LiveWorkRowTime, WorkStatusDot as LiveWorkStatusDot } from "./WorkStatusDot";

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

const ALIKE: SidebarGroupDifferences = { branch: false, provider: false };

export interface ThreadRowActions {
  activate: (conversation: Conversation, modifiers: SelectionModifiers) => void;
  closePreview: () => void;
  enterPreview: (conversationId: string, anchor: HTMLElement) => void;
  leavePreview: () => void;
  openMenu: (conversation: Conversation, anchor: { x: number; y: number }, submenu?: "snooze") => void;
  reopen: (conversation: Conversation) => void;
  setMenuTrigger: (id: string, node: HTMLButtonElement | null) => void;
  settle: (conversation: Conversation) => void;
  startDrag: (conversation: Conversation) => void;
}

export interface ActivityRowContext {
  view: AppView;
  highlightedConversationId: string | null;
  activeConversationId: string | null;
  conversations: readonly Conversation[];
  threadViewsById: ReadonlyMap<string, SidebarThreadView>;
  projectById: ReadonlyMap<string, Project>;
  providerLabel: (conversation: Conversation) => string;
  lookalikes: ReadonlyMap<string, SidebarGroupDifferences>;
  delegatedRequests: ReadonlyMap<string, readonly string[]>;
  waiting: PendingInteractionSource;
  detachedConversationIds: ReadonlySet<string>;
  splitConversationIds: ReadonlySet<string>;
  runs: readonly WorkspaceRun[];
  topLevelWatchers: ReadonlyMap<string, WatcherLinkView>;
  runningSubagents: ReadonlyMap<string, number>;
  snoozeNow: number;
  conversationMenu: string | null;
  renaming: string | null;
  preview: { conversationId?: string; describedId?: string };
  renameForm: (conversation: Conversation) => ReactNode;
  conversationActions: (conversation: Conversation) => ReactNode;
  actions: ThreadRowActions;
  listDrag: (conversationId: string) => boolean;
  selectable: boolean;
  selectedIds: ReadonlySet<string>;
}

interface ThreadRowProps {
  conversation: Conversation;
  position: number;
  setSize: number;
  sectionId: SidebarWorkSectionId;
  model: SidebarThreadView;
  project: Project | undefined;
  providerLabel: string;
  isActive: boolean;
  isDetached: boolean;
  isSplit: boolean;
  isSnoozed: boolean;
  describedBy: string | undefined;
  canOrganize: boolean;
  splitDrag: boolean;
  listDrag: boolean;
  showsBranch: boolean;
  showsProvider: boolean;
  watcherLabel: string | null;
  subagentCount: number;
  waiting: PendingInteractionSource;
  delegated: readonly string[];
  menuOpen: boolean;
  selectable: boolean;
  selectedCount: number;
  dragNote: string | undefined;
  menu: ReactNode;
  renameForm: ReactNode;
  actions: ThreadRowActions;
}

function watcherRowLabel(
  link: WatcherLinkView | undefined,
  conversations: readonly Conversation[],
): string | null {
  if (!link) return null;
  const watched = conversations.find(({ id }) => id === link.watchedConversationId);
  return `${watcherRowName(link.preset)}${watched ? `, watching ${watched.title}` : ""}`;
}

export function delegatedRequestIds(
  context: Pick<ActivityRowContext, "delegatedRequests">,
  conversationId: string,
): readonly string[] {
  return context.delegatedRequests.get(conversationId) ?? OWN_REQUESTS;
}

export function ActivityThreadRow({
  conversation,
  position,
  setSize,
  sectionId,
  memberDifferences,
  dragNote,
  context,
}: {
  conversation: Conversation;
  position: number;
  setSize: number;
  sectionId: SidebarWorkSectionId;
  memberDifferences?: SidebarGroupDifferences;
  dragNote?: string | undefined;
  context: ActivityRowContext;
}): React.JSX.Element {
  const { id, snoozedUntil } = conversation;
  const inWorkspace = context.view === "workspace";
  const isDetached = context.detachedConversationIds.has(id);
  const menuOpen = context.conversationMenu === id;
  const shows = memberDifferences ?? context.lookalikes.get(id) ?? ALIKE;
  return (
    <ThreadRow
      conversation={conversation}
      position={position}
      setSize={setSize}
      sectionId={sectionId}
      model={context.threadViewsById.get(id) ?? sidebarThreadView(conversation, context.activeConversationId)}
      project={context.projectById.get(conversation.projectId)}
      providerLabel={context.providerLabel(conversation)}
      isActive={inWorkspace && context.highlightedConversationId === id}
      isDetached={isDetached}
      isSplit={context.splitConversationIds.has(id)}
      isSnoozed={Boolean(snoozedUntil && Date.parse(snoozedUntil) > context.snoozeNow)}
      describedBy={context.preview.conversationId === id ? context.preview.describedId : undefined}
      canOrganize={canOrganizeThread(conversation, context.runs)}
      splitDrag={inWorkspace && !isDetached}
      listDrag={context.listDrag(id)}
      showsBranch={shows.branch}
      showsProvider={shows.provider}
      watcherLabel={watcherRowLabel(context.topLevelWatchers.get(id), context.conversations)}
      subagentCount={context.runningSubagents.get(id) ?? 0}
      waiting={context.waiting}
      delegated={delegatedRequestIds(context, id)}
      menuOpen={menuOpen}
      selectable={context.selectable}
      selectedCount={context.selectedIds.has(id) ? context.selectedIds.size : 0}
      dragNote={dragNote}
      menu={menuOpen ? context.conversationActions(conversation) : null}
      renameForm={context.renaming === id ? context.renameForm(conversation) : null}
      actions={context.actions}
    />
  );
}

const ThreadRow = memo(function ThreadRow({
  conversation,
  position,
  setSize,
  sectionId,
  model,
  project,
  providerLabel,
  isActive,
  isDetached,
  isSplit,
  isSnoozed,
  describedBy,
  canOrganize,
  splitDrag,
  listDrag,
  showsBranch: branchDiffers,
  showsProvider,
  watcherLabel,
  subagentCount,
  waiting,
  delegated,
  menuOpen,
  selectable,
  selectedCount,
  dragNote,
  menu,
  renameForm,
  actions,
}: ThreadRowProps): React.JSX.Element {
  const projectLabel = workProjectLabel(project);
  const repositoryLabel = workRepositoryLabel(project);
  const chatFolder = project?.workspaceKind === "scratch";
  const workingSince = model.run?.status === "running" ? model.run.startedAt : null;
  const { unread } = model;
  const receded = !isActive && !needsYou(model);
  const waitingOn = useWaitingText(
    waiting,
    delegated.length > 0 ? [conversation.id, ...delegated] : [conversation.id],
    asksYou(model),
  ) ?? (asksYou(model) ? null : pullRequestAlertText(conversation));
  const branchLabel = conversation.branch ?? (conversation.worktreePath ? "Worktree" : null);
  const projectText = chatFolder ? "Chat folder" : projectLabel;
  const showsBranch = branchDiffers && branchLabel !== null;
  const completedUnread = model.status === "idle" && unread && !conversation.markedUnreadAt;
  const statusWord = completedUnread
    ? statusLabels.completed
    : model.status === "completed" && !unread ? "Completed" : statusLabels[model.status];
  const together = selectedCount > 1;
  const reorders = Boolean(conversation.group) && listDrag;
  const accessibleContext = [
    conversation.title,
    selectedCount > 0 ? "Selected" : null,
    watcherLabel,
    providerLabel,
    projectLabel,
    repositoryLabel ? `Repository ${repositoryLabel}` : null,
    conversation.branch ? `Branch ${conversation.branch}` : conversation.worktreePath ? "Worktree" : null,
    statusWord,
    waitingOn,
    subagentCount > 0 ? subagentsRunningLabel(subagentCount) : null,
    isSnoozed ? "Snoozed" : null,
    conversation.pinnedAt ? "Pinned" : null,
    conversation.group ? `Group ${conversation.group.name}` : null,
    isDetached ? "Open in a separate chat window" : null,
    isSplit ? "Open in split view" : null,
    unread ? conversation.markedUnreadAt ? "Unread" : "New completion" : null,
  ].filter((value): value is string => Boolean(value)).join(", ");
  const openMenuAt = (anchor: { x: number; y: number }, submenu?: "snooze"): void => {
    actions.closePreview();
    actions.openMenu(conversation, anchor, submenu);
  };
  return (
    <div
      className={clsx(
        "activity-thread",
        `status-${model.status}`,
        isActive && "is-active",
        receded && "is-receded",
        isDetached && "is-detached",
        isSplit && "is-split",
        unread && "is-unread",
        menuOpen && "has-open-menu",
        selectedCount > 0 && "is-selected",
        canOrganize && !together && "has-thread-inline-actions",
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
      {renameForm ?? (
        <button
          type="button"
          ref={(node) => actions.setMenuTrigger(conversation.id, node)}
          className="activity-thread-select"
          data-sidebar-nav
          data-work-focus-id={`thread:${conversation.id}`}
          aria-current={isActive ? "page" : undefined}
          aria-label={accessibleContext}
          aria-description={`${workingSince ? `Working since ${new Date(workingSince).toLocaleString(INTERFACE_LOCALE)}. ` : ""}Right-click or press Shift+F10 for ${together ? `actions on ${chatCount(selectedCount)}` : "thread actions"}.${reorders && !together ? " Alt+Up or Alt+Down moves it within its group." : ""}${selectable ? ` Shift+Space ${selectedCount > 0 ? "deselects" : "selects"} it.` : ""}`}
          aria-keyshortcuts={[...(reorders ? ["Alt+ArrowUp", "Alt+ArrowDown"] : []), ...(selectable ? ["Shift+Space"] : [])].join(" ") || undefined}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `conversation-actions-${conversation.id}` : undefined}
          aria-describedby={describedBy}
          onPointerEnter={(event) => actions.enterPreview(conversation.id, event.currentTarget)}
          onPointerLeave={actions.leavePreview}
          onFocus={(event) => actions.enterPreview(conversation.id, event.currentTarget)}
          onBlur={actions.leavePreview}
          onPointerDown={conversation.archivedAt === null && (splitDrag || listDrag || together)
            ? (event) => startChatDrag(
                event,
                {
                  conversationId: conversation.id,
                  title: together ? chatCount(selectedCount) : conversation.title,
                  split: splitDrag && !together,
                  list: listDrag || together,
                },
                () => actions.startDrag(conversation),
              )
            : undefined}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            event.stopPropagation();
            const bounds = event.currentTarget.getBoundingClientRect();
            openMenuAt({ x: bounds.right, y: bounds.top });
          }}
          onClick={(event) => actions.activate(conversation, event)}
        >
          <span className="activity-thread-topline">
            <span className="activity-thread-dot" aria-hidden="true">
              <WorkStatusDot
                conversationId={conversation.id}
                kind={workSignal(model)}
                latestTurn={(conversation as Partial<ConversationShell>).latestTurn}
              />
            </span>
            <span className="activity-thread-title">{conversation.title}</span>
            {watcherLabel && <span className="thread-watcher-mark" aria-hidden="true">Watcher</span>}
            <SidebarConversationMarks pinned={Boolean(conversation.pinnedAt)} detached={isDetached} split={isSplit} />
            <SidebarSubagentBadge count={subagentCount} />
            <WorkRowTime updatedAt={conversation.updatedAt} workingSince={workingSince} />
          </span>
          <span className="activity-thread-context">
            <span className="activity-thread-mark" aria-hidden="true">
              {chatFolder ? <Folder size={14} /> : <ProjectMark project={project} size={14} />}
            </span>
            {dragNote !== undefined ? <span className="activity-thread-context-text">{dragNote}</span> : waitingOn === null && !chatFolder
              ? <ProjectName project={project} className="activity-thread-context-text">{projectText}</ProjectName>
              : <span className="activity-thread-context-text" data-waiting-on={waitingOn === null ? undefined : ""}>{waitingOn ?? projectText}</span>}
            {showsProvider && dragNote === undefined && (
              <span className="activity-thread-provider" aria-hidden="true">
                <ProviderBrandIcon providerId={conversation.providerId} size={12} />
              </span>
            )}
            {showsBranch && dragNote === undefined && (
              <span className="activity-thread-branch">
                <GitBranch size={14} aria-hidden="true" />
                <span>{branchLabel}</span>
              </span>
            )}
          </span>
        </button>
      )}
      {canOrganize && !together && (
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
              actions.closePreview();
              if (conversation.settledAt) actions.reopen(conversation);
              else actions.settle(conversation);
            }}
          >
            {conversation.settledAt ? <RotateCcw size={14} aria-hidden="true" /> : <CircleCheck size={14} aria-hidden="true" />}
            <span>{conversation.settledAt ? "Reopen" : "Settle"}</span>
          </button>
        </div>
      )}
      {menu}
    </div>
  );
});
