import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  Ellipsis,
  ListTodo,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from "lucide-react";
import type {
  Conversation,
  GitBranchInfo,
  GitStatusSnapshot,
  Project,
  ProjectAction,
} from "@shared/contracts";
import type { DetectedEditor, EditorId, PreferredEditor } from "@shared/editor-ids";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { useDismissibleMenu } from "../hooks/useDismissibleMenu";
import { useLoadedSurface } from "../hooks/useLoadedSurface";
import type { AppView } from "../appView";
import { navigateMenuItems } from "../utils/menuKeyboard";
import { sidebarThreadView } from "../utils/sidebarModel";
import type { WorkspaceRunsModel } from "../utils/workspaceRuns";
import { onHeaderBranchMenuRequest, requestCheckoutBranchMenu } from "../utils/checkoutBranchMenu";
import type { ConversationActionsMenu as ConversationActionsMenuComponent } from "./ConversationActionsMenu";
import { ProjectIcon, ProjectName } from "./ProjectIcon";
import { loadThreadActions } from "./sidebar/threadActionLoader";
import { TooltipButton } from "./TooltipButton";
import { IconButton } from "./ui";
import { useFocusOutDismiss } from "./workspace-header/useFocusOutDismiss";
import type { ChatDetailsSource } from "./workspace-header/details/chatDetailsTypes";
import type { ContextCompactionControl } from "../utils/contextCompactionControl";
import type { EnvironmentUsageSummary } from "../utils/environmentSummary";
import { lazySurface } from "./lazySurface";
import { SurfaceFailureControl, SurfaceFailureMenuItem, failedFloatingMenu, failedPopover } from "./surfaceFailure";

const ChatDetails = lazySurface(() => import("./workspace-header/details/ChatDetails"), ({ toggleSlot }, retry) => (
  createPortal(<SurfaceFailureControl name="Chat details" onRetry={retry} />, toggleSlot)
));
const WorkspaceBranchMenu = lazySurface(() => import("./WorkspaceBranchMenu"), failedPopover("The branch menu"));
const WorkspaceHeaderActions = lazySurface(async () => ({
  default: (await import("./workspace-header/WorkspaceHeaderActions")).WorkspaceHeaderActions,
}), ({ presentation }, retry) => {
  const Failure = presentation === "menu" ? SurfaceFailureMenuItem : SurfaceFailureControl;
  return <Failure name="The project actions" onRetry={retry} />;
});

export const HEADER_ACTIONS_COLLAPSE_WIDTH = 520;
const HEADER_OVERFLOW_MENU_ID = "workspace-header-overflow-menu";

export function headerActionsCollapsed(input: {
  containerWidth: number;
  compact: boolean;
  titleTruncatedAt?: number | null;
}): boolean {
  return input.compact
    || input.containerWidth < HEADER_ACTIONS_COLLAPSE_WIDTH
    || (input.titleTruncatedAt != null && input.containerWidth <= input.titleTruncatedAt);
}

function headerContentWidth(node: HTMLElement): number {
  const style = window.getComputedStyle(node);
  const width = node.clientWidth
    - (Number.parseFloat(style.paddingLeft) || 0)
    - (Number.parseFloat(style.paddingRight) || 0);
  return width > 0 ? width : Number.POSITIVE_INFINITY;
}

export function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

export type HeaderConversationMenu = Omit<
  ComponentProps<typeof ConversationActionsMenuComponent>,
  | "anchor"
  | "initialSubmenu"
  | "activity"
  | "conversation"
  | "thread"
  | "onDismiss"
  | "onSetPopover"
  | "onStartRename"
>;

type WorkspaceHeaderProps = {
  project: Project | null;
  conversation: Conversation | null;
  isServerConversation?: boolean;
  view: AppView;
  sidebarCollapsed: boolean;
  sidebarShortcut?: string;
  compact?: boolean;
  gitStatus: GitStatusSnapshot | null;
  gitNotice?: string | null;
  branches: GitBranchInfo[];
  branchesLoading?: boolean;
  branchesError?: string | null;
  actions: ProjectAction[];
  runs?: WorkspaceRunsModel | null;
  busy: boolean;
  checkoutPath?: string | null;
  filesAvailable?: boolean;
  preferredEditor?: PreferredEditor;
  detectedEditors?: readonly DetectedEditor[];
  conversationMenu?: HeaderConversationMenu | null;
  linkedTask?: { id: string; title: string } | null;
  onOpenTask?: (taskId: string) => void;
  onOpenSidebar?: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onCreateConversationInProject?: () => void;
  onRenameConversation?: (title: string) => void;
  onOpenFolder: () => void;
  onRevealFolder: () => void;
  onOpenFiles: () => void;
  onOpenChanges?: () => void;
  onOpenInEditor?: (editor: EditorId) => void;
  onAddAction?: () => void;
  onRefreshBranches: () => void;
  onSwitchBranch: (name: string, remote?: boolean) => void | Promise<void>;
  onCreateBranch: (name: string) => void | Promise<void>;
  onCreateConversationOnBranch: (branch: string) => void;
  onCreateConversationInWorktree: () => void;
  onCreateConversationInIsolatedWorktree: () => void;
  onCommit: () => void;
  onOpenPullRequest: () => void;
  onPushAndCreatePullRequest?: () => void;
  onFetch?: () => void;
  onPull: () => void;
  onPush: () => void;
  onRefreshGitStatus?: () => void;
  onOpenGitHistory?: () => void;
  onRunAction: (action: ProjectAction) => void;
  details?: ChatDetailsSource | null;
  followedPullRequest?: import("./pull-request-follow/followActions").FollowTarget;
  usage?: EnvironmentUsageSummary | null;
  onOpenUsage?: () => void;
  contextCompaction?: ContextCompactionControl | null;
};

export function WorkspaceHeader({
  project,
  conversation,
  isServerConversation = Boolean(conversation),
  view,
  sidebarCollapsed,
  sidebarShortcut,
  compact = false,
  gitStatus,
  gitNotice = null,
  branches,
  branchesLoading,
  branchesError,
  actions,
  runs = null,
  busy,
  checkoutPath = null,
  filesAvailable = true,
  preferredEditor,
  detectedEditors,
  conversationMenu = null,
  linkedTask = null,
  onOpenTask,
  onOpenSidebar,
  onOpenSettings,
  onCloseSettings,
  onCreateConversationInProject,
  onRenameConversation,
  onOpenFolder,
  onRevealFolder,
  onOpenFiles,
  onOpenChanges,
  onOpenInEditor,
  onAddAction: onAddProjectAction,
  onRefreshBranches,
  onSwitchBranch,
  onCreateBranch,
  onCreateConversationOnBranch,
  onCreateConversationInWorktree,
  onCreateConversationInIsolatedWorktree,
  onCommit,
  onOpenPullRequest,
  onPushAndCreatePullRequest,
  onFetch,
  onPull,
  onPush,
  onRefreshGitStatus,
  onOpenGitHistory,
  onRunAction,
  details,
  followedPullRequest,
  usage = null,
  onOpenUsage,
  contextCompaction = null,
}: WorkspaceHeaderProps): React.JSX.Element {
  const headerRef = useRef<HTMLElement>(null);
  const titleButtonRef = useRef<HTMLButtonElement | null>(null);
  const titleHintId = useId();
  const title = view === "home"
    ? "New chat"
    : view === "settings"
      ? "Settings"
      : view === "tasks"
        ? "Tasks"
        : view === "schedules"
          ? "Schedules"
          : view === "library"
          ? "Library"
          : conversation?.title ?? project?.name ?? "Workspace";
  const [headerWidth, setHeaderWidth] = useState(Number.POSITIVE_INFINITY);
  const [titleTruncation, setTitleTruncation] = useState<{ title: string; width: number; actionsWidth: number } | null>(null);
  const titleTruncatedAt = titleTruncation?.title === title ? titleTruncation.width : null;
  const collapsed = headerActionsCollapsed({ containerWidth: headerWidth, compact, titleTruncatedAt });
  const [titleAnchor, setTitleAnchor] = useState<{ x: number; y: number } | null>(null);
  const { menu, toggleMenu, dismissMenu, setMenuTrigger, setMenuPopover } =
    useDismissibleMenu<"overflow" | "title" | "branches">();
  const overflowAnchorRef = useRef<HTMLDivElement>(null);
  const restoreOverflowFocus = useRef(false);
  const branchAnchorRef = useRef<HTMLDivElement | null>(null);
  const dismissOnFocusOut = useCallback(() => dismissMenu("context-change"), [dismissMenu]);
  useFocusOutDismiss(overflowAnchorRef, menu === "overflow", dismissOnFocusOut);
  useFocusOutDismiss(branchAnchorRef, menu === "branches", dismissOnFocusOut);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [detailsSlot, setDetailsSlot] = useState<HTMLSpanElement | null>(null);
  const renameCommittedRef = useRef(false);
  const [actionsContainer] = useState(() => {
    const container = document.createElement("div");
    container.className = "header-actions-portal";
    return container;
  });
  const ConversationActionsMenu = useLoadedSurface(loadThreadActions, menu === "title", failedFloatingMenu("The chat menu"));
  useNativePreviewSuspension(menu !== null);

  useLayoutEffect(() => {
    const node = headerRef.current;
    if (!node) return;
    const update = (): void => setHeaderWidth(headerContentWidth(node));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const workspaceActions = view === "workspace" && project !== null;
  const titleMenuAvailable = view === "workspace"
    && conversation !== null
    && isServerConversation
    && conversationMenu !== null;
  const editingTitle = renaming !== null;
  useLayoutEffect(() => {
    if (collapsed && restoreOverflowFocus.current && document.activeElement === document.body) {
      overflowAnchorRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }
    restoreOverflowFocus.current = false;
    let pendingFold: MutationObserver | undefined;
    const checkTitleTruncation = (): void => {
      pendingFold?.disconnect();
      const node = headerRef.current;
      const cluster = node?.querySelector<HTMLElement>(".header-actions");
      if (!node || !cluster || actionsContainer.parentElement !== cluster) return;
      const width = headerContentWidth(node);
      if (!Number.isFinite(width) || headerActionsCollapsed({ containerWidth: width, compact })) return;
      const actionsWidth = cluster.getBoundingClientRect().width;
      const record = titleTruncation?.title === title ? titleTruncation : null;
      const titleText = node.querySelector<HTMLElement>(".header-breadcrumb .header-title-text");
      const overflow = titleText ? titleText.scrollWidth - titleText.clientWidth : 0;
      if (overflow > 1) {
        if (cluster.querySelector('.header-split-chevron[aria-expanded="true"]')) {
          pendingFold ??= new MutationObserver(checkTitleTruncation);
          pendingFold.observe(actionsContainer, { subtree: true, childList: true, attributeFilter: ["aria-expanded"] });
          return;
        }
        const truncatedAt = Math.max(width + Math.ceil(overflow) - 1, record?.width ?? 0);
        if (record?.width === truncatedAt && record.actionsWidth === actionsWidth) return;
        restoreOverflowFocus.current = pendingFold !== undefined;
        setTitleTruncation({ title, width: truncatedAt, actionsWidth });
      } else {
        pendingFold = undefined;
        if (record && Math.abs(record.actionsWidth - actionsWidth) > 1) setTitleTruncation(null);
      }
    };
    checkTitleTruncation();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(checkTitleTruncation);
    for (const selector of [".header-breadcrumb", ".header-title-text", ".header-actions"]) {
      const node = headerRef.current?.querySelector(selector);
      if (node) observer?.observe(node);
    }
    return () => {
      observer?.disconnect();
      pendingFold?.disconnect();
    };
  }, [actionsContainer, collapsed, compact, editingTitle, project?.name, title, titleMenuAvailable, titleTruncation, workspaceActions]);

  useEffect(() => {
    dismissMenu("context-change");
  }, [conversation?.id, dismissMenu, project?.id]);
  const gitRoot = gitStatus?.root ?? null;
  const openMenuRef = useRef(menu);
  openMenuRef.current = menu;
  useEffect(() => {
    if (openMenuRef.current === "branches") dismissMenu("context-change");
  }, [dismissMenu, gitRoot]);
  useEffect(() => {
    if (!collapsed && menu === "overflow") dismissMenu("context-change");
  }, [collapsed, dismissMenu, menu]);
  if (renaming && renaming.id !== conversation?.id) setRenaming(null);

  const mountInlineActions = useCallback((node: HTMLDivElement | null) => {
    if (node && !collapsed) node.appendChild(actionsContainer);
  }, [actionsContainer, collapsed]);
  const mountMenuActions = useCallback((node: HTMLDivElement | null) => {
    if (node && collapsed) node.appendChild(actionsContainer);
  }, [actionsContainer, collapsed]);

  const showGit = workspaceActions && gitStatus?.isRepository === true;
  const detailsChatId = workspaceActions && isServerConversation ? conversation?.id : undefined;
  const presentation = collapsed ? "menu" : "toolbar";
  const closeOverflow = (): void => {
    if (menu === "overflow") dismissMenu("selection");
  };
  const openBranches = (): void => {
    if (requestCheckoutBranchMenu()) return;
    const quickAction = document.activeElement?.closest<HTMLButtonElement>('[data-header-menu="git"] .header-split-primary');
    setMenuTrigger("branches", quickAction ?? headerRef.current?.querySelector<HTMLButtonElement>(collapsed
      ? ".header-overflow-button"
      : '[data-header-menu="git"] .header-split-chevron') ?? null);
    onRefreshBranches();
    if (menu !== "branches") toggleMenu("branches");
  };
  const branchRequestRef = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    branchRequestRef.current = () => {
      if (!showGit || !project || busy) return false;
      openBranches();
      return true;
    };
  });
  useEffect(() => onHeaderBranchMenuRequest(() => branchRequestRef.current()), []);
  const showProjectCrumb = view === "workspace" && project !== null && conversation !== null;
  const withoutProject = project?.workspaceKind === "scratch";
  const onAddAction = withoutProject ? undefined : onAddProjectAction;
  const newChatInProjectLabel = withoutProject ? "New chat without a project" : `New chat in ${project?.name}`;
  const taskLink = view === "workspace" && conversation !== null && !renaming && onOpenTask ? linkedTask : null;

  const startRename = (): void => {
    if (!conversation || !onRenameConversation) return;
    renameCommittedRef.current = false;
    dismissMenu("context-change");
    setRenaming({ id: conversation.id, title: conversation.title });
  };
  const commitRename = (value: string): void => {
    setRenaming(null);
    if (!conversation || !onRenameConversation || !renaming) return;
    const resolution = resolveRenameCommit({ title: value, originalTitle: renaming.title });
    if (resolution.action === "commit") onRenameConversation(resolution.title);
    window.requestAnimationFrame(() => titleButtonRef.current?.focus());
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      renameCommittedRef.current = true;
      setRenaming(null);
      window.requestAnimationFrame(() => titleButtonRef.current?.focus());
    }
  };
  const handleTitleDoubleClick = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("[data-thread-title-chevron]")) return;
    startRename();
  };

  const headerActions = workspaceActions ? (
    <Suspense fallback={null}>
      <WorkspaceHeaderActions
        key={`${project.id}:${conversation?.id ?? "draft"}`}
        presentation={presentation}
        focusMenuId={collapsed && menu === "overflow" ? HEADER_OVERFLOW_MENU_ID : null}
        projectId={project.id}
        projectName={project.name}
        actions={actions}
        runs={runs}
        checkoutPath={checkoutPath}
        filesAvailable={filesAvailable}
        {...(preferredEditor ? { preferredEditor } : {})}
        {...(detectedEditors ? { detectedEditors } : {})}
        gitStatus={showGit ? gitStatus : null}
        busy={busy}
        gitNotice={gitNotice}
        onRunAction={onRunAction}
        {...(onAddAction ? { onAddAction } : {})}
        onOpenFolder={onOpenFolder}
        onRevealFolder={onRevealFolder}
        onOpenFiles={onOpenFiles}
        {...(onOpenInEditor ? { onOpenInEditor } : {})}
        onCommit={onCommit}
        onPush={onPush}
        onPull={onPull}
        {...(onFetch ? { onFetch } : {})}
        onOpenPullRequest={onOpenPullRequest}
        onPushAndCreatePullRequest={onPushAndCreatePullRequest ?? onPush}
        onOpenBranches={openBranches}
        {...(onRefreshGitStatus ? { onRefreshGitStatus } : {})}
        {...(onOpenGitHistory ? { onOpenGitHistory } : {})}
        onRequestMenuClose={closeOverflow}
      />
    </Suspense>
  ) : null;

  return (
    <header ref={headerRef} className="workspace-header drag-region">
      <div className="header-leading">
        {onOpenSidebar && (
          <IconButton label="Toggle project navigation" shortcut={sidebarShortcut} className="menu-button" aria-pressed={!sidebarCollapsed} onClick={onOpenSidebar}>
            {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </IconButton>
        )}
        <nav className="header-breadcrumb" aria-label="Chat breadcrumb">
          {showProjectCrumb && (
            <>
              {onCreateConversationInProject ? (
                <TooltipButton
                  type="button"
                  className="header-breadcrumb-project"
                  aria-label={newChatInProjectLabel}
                  tooltip={newChatInProjectLabel}
                  onClick={onCreateConversationInProject}
                >
                  <ProjectIcon project={project} size={14} />
                  <ProjectName project={project}>{project.name}</ProjectName>
                </TooltipButton>
              ) : (
                <span className="header-breadcrumb-project">
                  <ProjectIcon project={project} size={14} />
                  <ProjectName project={project}>{project.name}</ProjectName>
                </span>
              )}
              <span className="header-breadcrumb-separator" aria-hidden="true">/</span>
            </>
          )}
          <div className={taskLink ? "header-title-wrap has-task-link" : "header-title-wrap"}>
            {renaming ? (
              <input
                autoFocus
                className="header-title-input"
                aria-label="Chat title"
                defaultValue={renaming.title}
                maxLength={200}
                onFocus={(event) => event.currentTarget.select()}
                onBlur={(event) => {
                  if (renameCommittedRef.current) return;
                  commitRename(event.currentTarget.value);
                }}
                onKeyDown={handleRenameKeyDown}
              />
            ) : (
              <h1>
                {titleMenuAvailable ? (
                  <TooltipButton
                    ref={(node) => {
                      titleButtonRef.current = node;
                      setMenuTrigger("title", node);
                    }}
                    type="button"
                    className="header-title-button"
                    tooltip="Chat actions · double-click to rename"
                    aria-describedby={titleHintId}
                    aria-haspopup="menu"
                    aria-expanded={menu === "title"}
                    aria-controls={conversation ? `conversation-actions-${conversation.id}` : undefined}
                    onClick={(event) => {
                      if (event.detail > 1) return;
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setTitleAnchor({ x: bounds.left, y: bounds.bottom + 4 });
                      toggleMenu("title");
                    }}
                    onDoubleClick={handleTitleDoubleClick}
                    onKeyDown={(event) => {
                      if (event.key === "F2") {
                        event.preventDefault();
                        startRename();
                      }
                    }}
                  >
                    <span className="header-title-text">{title}</span>
                    <ChevronDown size={14} aria-hidden="true" data-thread-title-chevron className="header-title-chevron" />
                  </TooltipButton>
                ) : (
                  <span className="header-title-text">{title}</span>
                )}
              </h1>
            )}
            {titleMenuAvailable && !renaming && (
              <span id={titleHintId} className="visually-hidden">Chat actions · double-click to rename</span>
            )}
          </div>
          {taskLink && onOpenTask && (
            <TooltipButton
              type="button"
              className="header-task-link"
              tooltip={taskLink.title}
              onClick={() => onOpenTask(taskLink.id)}
            >
              <ListTodo size={14} aria-hidden="true" />
              <span>Task</span>
            </TooltipButton>
          )}
        </nav>
      </div>

      <div className="header-trailing no-drag" data-chat-header-actions>
        {workspaceActions && (
          <>
            <div className="header-actions" ref={mountInlineActions} />
            <div ref={overflowAnchorRef} className="header-overflow-anchor" hidden={!collapsed}>
              <IconButton
                ref={(node) => setMenuTrigger("overflow", node)}
                label="More header actions"
                className="header-overflow-button"
                aria-haspopup="menu"
                aria-expanded={menu === "overflow"}
                aria-controls={HEADER_OVERFLOW_MENU_ID}
                onClick={() => toggleMenu("overflow")}
              >
                <Ellipsis size={16} />
              </IconButton>
              <div
                ref={(node) => setMenuPopover("overflow", node)}
                id={HEADER_OVERFLOW_MENU_ID}
                className="header-popover header-overflow-popover"
                role="menu"
                aria-label="Header actions"
                hidden={!collapsed || menu !== "overflow"}
                onKeyDown={(event) => {
                  if (collapsed) navigateMenuItems(event, '[role="menuitem"]');
                }}
              >
                <div ref={mountMenuActions} className="header-actions-menu-host" />
                {createPortal(headerActions, actionsContainer)}
              </div>
            </div>
          </>
        )}
        {showGit && menu === "branches" && project && (
          <div
            ref={(node) => {
              branchAnchorRef.current = node;
              setMenuPopover("branches", node);
            }}
            className="header-branch-anchor"
            data-header-menu="branch"
          >
            <Suspense fallback={<div className="header-popover" role="status">Loading branches…</div>}>
              <WorkspaceBranchMenu
                project={project}
                conversation={conversation}
                gitStatus={gitStatus}
                branches={branches}
                branchesLoading={branchesLoading}
                branchesError={branchesError}
                busy={busy}
                onClose={() => dismissMenu("selection")}
                onRefreshBranches={onRefreshBranches}
                onSwitchBranch={onSwitchBranch}
                onCreateBranch={onCreateBranch}
                onCreateConversationInWorktree={onCreateConversationInWorktree}
                onCreateConversationOnBranch={onCreateConversationOnBranch}
                onCreateConversationInIsolatedWorktree={onCreateConversationInIsolatedWorktree}
              />
            </Suspense>
          </div>
        )}
        {detailsChatId && <span ref={setDetailsSlot} style={{ display: "contents" }} />}
        {view === "settings" ? (
          <IconButton label="Close settings" onClick={onCloseSettings}><Settings size={16} /></IconButton>
        ) : view !== "workspace" ? (
          <IconButton label="Open settings" onClick={onOpenSettings}><Settings size={16} /></IconButton>
        ) : null}
      </div>
      {detailsChatId && detailsSlot && (
        <Suspense fallback={null}>
          <ChatDetails
            key={detailsChatId}
            headerRef={headerRef}
            toggleSlot={detailsSlot}
            conversationId={detailsChatId}
            followedPullRequest={followedPullRequest?.conversationId === detailsChatId ? followedPullRequest : undefined}
            checkoutPath={checkoutPath ?? project?.name}
            preferredEditor={preferredEditor}
            detectedEditors={detectedEditors}
            details={details}
            onOpenFolder={onOpenFolder}
            onOpenInEditor={onOpenInEditor}
            onAddAction={onAddAction}
            gitStatus={showGit ? gitStatus : null}
            gitBusy={busy}
            git={showGit ? {
              notice: gitNotice,
              onOpenBranches: openBranches,
              onCommit,
              onPush,
              onPull,
              onFetch,
              onOpenPullRequest,
              onPushAndCreatePullRequest: onPushAndCreatePullRequest ?? onPush,
              onOpenHistory: onOpenGitHistory,
              onRefreshStatus: onRefreshGitStatus,
            } : undefined}
            onOpenChanges={showGit && filesAvailable ? onOpenChanges : undefined}
            usage={usage && onOpenUsage ? { summary: usage, onOpen: onOpenUsage, compaction: contextCompaction } : null}
          />
        </Suspense>
      )}
      {menu === "title" && ConversationActionsMenu && conversation && conversationMenu && (
        <ConversationActionsMenu
          {...conversationMenu}
          onProjectSettings={withoutProject ? undefined : conversationMenu.onProjectSettings}
          {...(titleAnchor ? { anchor: titleAnchor } : {})}
          activity={false}
          conversation={conversation}
          thread={sidebarThreadView(conversation, conversationMenu.activeConversationId)}
          onDismiss={(reason) => dismissMenu(reason)}
          onSetPopover={(node) => setMenuPopover("title", node)}
          onStartRename={startRename}
        />
      )}
    </header>
  );
}
