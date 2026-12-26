import {
  Fragment,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  Check,
  Columns2,
  FolderOpen,
  Pencil,
  Search,
  Settings,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import clsx from "clsx";
import type { Conversation, ConversationShell, Project, ProjectGroupingMode } from "@shared/contracts";
import { projectRepositoryLimitChoices } from "../../../shared/project-repository-limit";
import { useThreadPreview } from "./sidebar/useThreadPreview";
import { HintButton } from "./HintButton";
import { agentRequestProviderName } from "../utils/agentInput";
import { focusModalOnAnimationFrame, trapModalFocus } from "../utils/modalFocus";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useDismissibleMenu } from "../hooks/useDismissibleMenu";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { useSnoozeClock } from "../hooks/useSnoozeClock";
import {
  COLLAPSIBLE_WORK_SECTIONS,
  WORK_ROW_COMPACT_HEIGHT,
  WORK_ROW_HEIGHT,
  useSidebarWorkIndex,
  type PaginatedWorkSectionId,
  type WorkIndexItem,
} from "../hooks/useSidebarWorkIndex";
import {
  groupWorkThreads,
  nextSidebarNavigationIndex,
  isSidebarNavigationKey,
  sidebarThreadView,
  sidebarThreadViewMap,
  sortSidebarThreadViews,
  type SidebarThreadView,
  type SidebarWorkSectionId,
} from "../utils/sidebarModel";
import {
  createSidebarListingSelectors,
  type ArchivedLineageShell,
  listedThreadViews,
  sidebarHighlightedConversationId,
  withDelegatedAttention,
  withSubagentWait,
} from "../utils/sidebarListing";
import { applyGroupPreview, gatherGroupedThreads } from "../utils/sidebarGroups";
import { useSidebarGroupDrag } from "../hooks/useSidebarGroupDrag";
import { navigateMenuItems } from "../utils/menuKeyboard";
import { startChatDrag } from "../utils/chatDrag";
import { WatcherWorkRow } from "./sidebar/WatcherWorkRow";
import { nestWatcherThreads } from "../utils/watcherSidebar";
import { loadThreadActions } from "./sidebar/threadActionLoader";
import { useSidebarGroupToggles } from "./sidebar/sidebarGroupToggles";
import { isWorkGroupMenu, useWorkGroupHeadings } from "./sidebar/useWorkGroupHeadings";
import { useSidebarGroupActions } from "./sidebar/SidebarGroupActions";
import { useLoadedSurface } from "../hooks/useLoadedSurface";
import "./sidebar/thread-actions.css";
import { IconButton, LoadingMark } from "./ui";
import { loadMultiSpawnDialog } from "./lazySurfaceLoaders";
import { tasksNeedingYou } from "./sidebar/sidebarTaskCount";
import type { AppView } from "../appView";
import { ProjectScopePicker } from "./sidebar/ProjectScopePicker";
import { SidebarAurora } from "./sidebar/SidebarAurora";
import { sidebarAuroraActivity } from "./sidebar/sidebarAuroraActivity";
import "./sidebar/workspace-navigation.css";
import type { SidebarProps } from "./sidebar/SidebarProps";
import { EMPTY_DETACHED_CONVERSATION_IDS } from "./sidebar/SidebarConversationMarks";
import {
  ActivityThreadRow,
  statusLabels,
  workProjectLabel,
  workRepositoryLabel,
  type ActivityRowContext,
} from "./sidebar/ActivityThreadRow";
import { WorkSectionHeading, WorkShowMore } from "./sidebar/WorkIndexSection";
import { WorkingShelf } from "./sidebar/WorkingShelf";
import { SidebarFooter } from "./sidebar/SidebarFooter";
import { SIDEBAR_UNDO_TIMEOUT_MS, SidebarUndoNotice, useSidebarUndo } from "./sidebar/SidebarUndoNotice";
import { useWorkingShelfEnabled } from "./sidebar/sidebarPreferences";
import { ProfileChipRow, ProfileLabelPill } from "./sidebar/ProfileChipRow";
import { useProfileSwitchMotion } from "../hooks/useProfileSwitchMotion";
import { projectStatusRollups } from "../utils/profileStatus";
import {
  ALL_PROJECTS,
  parseStoredWorkScope,
  workScopeDirection,
  workScopeIncludes,
} from "../utils/workScope";
const WORK_DONE_PAGE_SIZE = 10;
const INITIAL_DONE_VISIBLE: Readonly<Record<PaginatedWorkSectionId, number>> = {
  done: WORK_DONE_PAGE_SIZE,
  "no-project-done": WORK_DONE_PAGE_SIZE,
};
const WORK_SECTIONS_STORAGE_KEY = "inertia:sidebar:work-sections:v1";
const PERSISTED_WORK_SECTIONS: readonly SidebarWorkSectionId[] = [...COLLAPSIBLE_WORK_SECTIONS, "working"];
const EMPTY_CONVERSATIONS: readonly ConversationShell[] = [];
const EMPTY_ARCHIVED_LINEAGE: readonly ArchivedLineageShell[] = [];

function groupingLabel(mode: ProjectGroupingMode): string {
  if (mode === "repository") return "Repository";
  if (mode === "repository-path") return "Repository + folder";
  return "Keep separate";
}

function workFocusConversationId(identity: string): string | null {
  const prefix = ["thread-actions:", "thread:", "watcher:"].find((candidate) => identity.startsWith(candidate));
  return prefix ? identity.slice(prefix.length) : null;
}

function focusShelfIdentity(shelf: HTMLElement | null, identity: string): boolean {
  const target = [...(shelf?.querySelectorAll<HTMLElement>("[data-work-focus-id]") ?? [])]
    .find((candidate) => candidate.dataset.workFocusId === identity);
  target?.focus({ preventScroll: false });
  return Boolean(target);
}

function workConversationIdentities(conversationId: string): readonly string[] {
  return [`thread:${conversationId}`, `watcher:${conversationId}`];
}

function SidebarView({
  snapshot,
  connectionStatus,
  view,
  open,
  concealed = false,
  busy,
  layoutWidth,
  onClose,
  onViewChange, onOpenHome,
  onImportProject,
  onSelectConversation,
  detachedConversationIds = EMPTY_DETACHED_CONVERSATION_IDS,
  detachedChatLimitReached = false,
  splitConversationIds,
  splitViewFull,
  onOpenConversationInSplit,
  onOpenConversationInWindow,
  onCloseConversationSplit,
  onCreateConversation,
  onChooseNewChatProject,
  onOpenMultiSpawn,
  onOpenDailyWork,
  onOpenAgentSettings,
  newChatShortcut,
  tasksShortcut,
  settingsShortcut,
  dailyWorkOpen,
  onRenameConversation,
  onMarkConversationUnread,
  onRegenerateConversationTitle,
  onOpenProjectSettings,
  onPinConversation,
  onSnoozeConversation,
  onArchiveConversation,
  onSettleConversation,
  onRestoreConversation,
  onUnarchiveConversation,
  onDeleteConversation,
  onAcknowledgeRun,
  onDismissRun,
  onOpenProject,
  onRenameProject,
  onSetProjectGrouping,
  onSetProjectGitRepositoryLimit,
  onRemoveProject,
  onUpdateProjectAppearance,
  appUpdate,
  updateEverything,
  workScope,
  profileActions,
  profileShortcutLabel,
  profileSwipeEnabled = false,
}: SidebarProps): React.JSX.Element {
  const { scope, profiles, order: scopeOrder, select: selectScope, step: stepScope } = workScope;
  const [query, setQuery] = useState("");
  const {
    menu,
    toggleMenu,
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
  } = useDismissibleMenu<string>();
  const projectMenu = menu?.[0] === ":" ? menu.slice(1) : null;
  const conversationMenu = projectMenu || isWorkGroupMenu(menu) ? null : menu;
  const ConversationActionsMenu = useLoadedSurface(loadThreadActions, conversationMenu !== null);
  const groupToggles = useSidebarGroupToggles();
  const groupActions = useSidebarGroupActions();
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number } | undefined>();
  const [initialSubmenu, setInitialSubmenu] = useState<"snooze" | undefined>();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameOriginalRef = useRef("");
  const renameFocusRef = useRef<string | null>(null);
  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const [projectRenameDraft, setProjectRenameDraft] = useState("");
  const [doneVisible, setDoneVisible] = useState(INITIAL_DONE_VISIBLE);
  const [expandedWorkSections, setExpandedWorkSections] = useState<Set<SidebarWorkSectionId>>(() => {
    try {
      const stored = (window.localStorage.getItem(WORK_SECTIONS_STORAGE_KEY) ?? "")
        .split(",");
      return new Set(PERSISTED_WORK_SECTIONS.filter((section) => (
        stored.includes(section)
      )));
    } catch { return new Set(); }
  });
  const allConversations = snapshot?.conversations ?? EMPTY_CONVERSATIONS;
  const archivedLineage = snapshot?.archivedDelegatedChildren ?? EMPTY_ARCHIVED_LINEAGE;
  const [listing] = useState(createSidebarListingSelectors<ConversationShell>);
  const conversations = useMemo(() => listing.listed(allConversations), [allConversations, listing]);
  const activeConversationId = snapshot?.activeConversationId ?? null;
  const highlightedConversationId = useMemo(
    () => sidebarHighlightedConversationId(allConversations, activeConversationId, archivedLineage),
    [activeConversationId, allConversations, archivedLineage],
  );
  const preview = useThreadPreview(conversations, snapshot?.projects ?? [], Boolean(menu));
  const snoozeNow = useSnoozeClock(conversations);
  const sidebarRef = useRef<HTMLElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const workFocusIdentityRef = useRef<string | null>(null);
  const workFocusIndexRef = useRef<number | null>(null);
  const workFocusConversationIdsRef = useRef<readonly string[]>([]);
  const onCloseRef = useRef(onClose);
  const mobile = useMediaQuery("(max-width: 760px)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  useNativePreviewSuspension(Boolean(
    conversationMenu
      || projectMenu
      || (mobile && open),
  ));
  const compact = snapshot?.settings.compactSidebar ?? false;
  const workingShelfEnabled = useWorkingShelfEnabled();
  const newChatShortcutId = useId();
  const globalGrouping = snapshot?.settings.projectGrouping ?? "separate";

  useEffect(() => setDoneVisible(INITIAL_DONE_VISIBLE), [query]);
  useLayoutEffect(() => {
    if (!projectMenu) return;
    sidebarRef.current?.querySelector<HTMLButtonElement>(
      `[data-project-menu-id="${projectMenu}"] [role^="menuitem"]:not([disabled])`,
    )
      ?.focus({ preventScroll: true });
  }, [projectMenu]);
  useEffect(() => {
    try {
      window.localStorage.setItem(
        WORK_SECTIONS_STORAGE_KEY,
        [...expandedWorkSections].join(","),
      );
    } catch { /* Storage can be unavailable in hardened renderer sessions. */ }
  }, [expandedWorkSections]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const clearWorkFocusIfUnowned = (event: Event): void => {
      const target = event.target;
      const focusOwner = target instanceof Element
        ? target.closest("[data-work-focus-id], [data-work-focus-owner]")
        : null;
      if (focusOwner && (sidebarRef.current?.contains(focusOwner)
        || (focusOwner instanceof HTMLElement && /^(?:thread-actions|group):/u.test(focusOwner.dataset.workFocusOwner ?? "")))) return;
      workFocusIdentityRef.current = null;
      workFocusIndexRef.current = null;
      workFocusConversationIdsRef.current = [];
    };
    document.addEventListener("focusin", clearWorkFocusIfUnowned);
    document.addEventListener("pointerdown", clearWorkFocusIfUnowned, true);
    return () => {
      document.removeEventListener("focusin", clearWorkFocusIfUnowned);
      document.removeEventListener("pointerdown", clearWorkFocusIfUnowned, true);
    };
  }, []);

  useEffect(() => {
    if (!mobile || !open) return;
    const sidebar = sidebarRef.current;
    const restoreFocus = focusModalOnAnimationFrame(() => (
      sidebar?.querySelector<HTMLElement>('[aria-label="Close navigation"]')?.focus({ preventScroll: true })
    ));
    const onKeyDown = (event: KeyboardEvent): void => {
      // Project search is portalled above the drawer and owns its own focus.
      if (event.target instanceof Node && !sidebar?.contains(event.target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (sidebar) trapModalFocus(event, sidebar);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreFocus();
    };
  }, [mobile, open]);

  const projectById = useMemo(
    () => new Map((snapshot?.projects ?? []).map((project) => [project.id, project])),
    [snapshot?.projects],
  );
  const regularProjects = useMemo(
    () => (snapshot?.projects ?? []).filter(({ workspaceKind }) => workspaceKind !== "scratch"),
    [snapshot?.projects],
  );
  const scratchProjectIds = useMemo(
    () => new Set((snapshot?.projects ?? []).filter(({ workspaceKind }) => workspaceKind === "scratch").map(({ id }) => id)),
    [snapshot?.projects],
  );
  const delegatedAttention = useMemo(
    () => listing.attention(allConversations, archivedLineage),
    [allConversations, archivedLineage, listing],
  );
  const { pending: runningSubagents, working: workingSubagents } = useMemo(
    () => listing.subagents(allConversations, archivedLineage),
    [allConversations, archivedLineage, listing],
  );
  const ownThreadViewsById = useMemo(
    () => sidebarThreadViewMap(conversations, activeConversationId, snapshot?.runs ?? []),
    [activeConversationId, conversations, snapshot?.runs],
  );
  const taskThreadViewsById = useMemo(
    () => sidebarThreadViewMap(allConversations, activeConversationId, snapshot?.runs ?? []),
    [activeConversationId, allConversations, snapshot?.runs],
  );
  const attentionViewsById = useMemo(
    () => withDelegatedAttention(ownThreadViewsById, delegatedAttention),
    [delegatedAttention, ownThreadViewsById],
  );
  const threadViewsById = useMemo(
    () => withSubagentWait(attentionViewsById, workingSubagents),
    [attentionViewsById, workingSubagents],
  );
  const auroraActivity = useMemo(() => sidebarAuroraActivity(listedThreadViews(conversations, threadViewsById)), [conversations, threadViewsById]);
  const profileRollups = useMemo(
    () => projectStatusRollups(listedThreadViews(conversations, threadViewsById), snoozeNow),
    [conversations, snoozeNow, threadViewsById],
  );
  const tasksNeedYou = useMemo(() => tasksNeedingYou({
    todos: snapshot?.todos,
    conversations: allConversations,
    threadViews: taskThreadViewsById,
    projectIds: scope.projectIds,
    now: Date.now(),
  }), [allConversations, scope.projectIds, snapshot?.todos, taskThreadViewsById]);
  const activityThreads = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return sortSidebarThreadViews(
      conversations
        .filter((conversation) => {
          if (!workScopeIncludes(scope, conversation.projectId)) return false;
          if (!needle) return true;
          const project = projectById.get(conversation.projectId);
          const providerLabel = snapshot?.settings.providerIdentityLabels[conversation.providerId]
            ?? agentRequestProviderName(conversation.providerId);
          const projectLabel = workProjectLabel(project);
          const repositoryLabel = workRepositoryLabel(project);
          return [
            conversation.title,
            conversation.group?.name,
            conversation.branch,
            providerLabel,
            projectLabel,
            repositoryLabel,
            project?.path,
            project?.repositoryRoot,
            project?.repositoryRelativePath,
          ].some((value) => value?.toLocaleLowerCase().includes(needle));
        })
        .map((conversation) => threadViewsById.get(conversation.id)!),
    );
  }, [
    scope,
    projectById,
    query,
    conversations,
    snapshot?.settings.providerIdentityLabels,
    threadViewsById,
  ]);
  const watcherLinks = snapshot?.watchers;
  const groupDrag = useSidebarGroupDrag({
    enabled: Boolean(groupActions) && connectionStatus === "online",
    motionEnabled: !reducedMotion,
    sidebarRef,
    navigationRef,
    conversation: (conversationId) => threadViewsById.get(conversationId)?.conversation,
    commit: (conversation, preview) => groupActions?.set(
      conversation,
      preview.group,
      preview.group ? { beforeConversationId: preview.beforeConversationId } : undefined,
    ) ?? Promise.resolve(),
  });
  const arrangedThreads = useMemo(
    () => applyGroupPreview(activityThreads, groupDrag.preview),
    [activityThreads, groupDrag.preview],
  );
  const nestedWork = useMemo(
    () => nestWatcherThreads(arrangedThreads, watcherLinks),
    [arrangedThreads, watcherLinks],
  );
  const workSections = useMemo(
    () => gatherGroupedThreads(
      groupWorkThreads(nestedWork.threads, snoozeNow, scratchProjectIds, { workingShelf: workingShelfEnabled }),
    ),
    [nestedWork.threads, snoozeNow, scratchProjectIds, workingShelfEnabled],
  );
  const listSections = useMemo(() => workSections.filter(({ id }) => id !== "working"), [workSections]);
  const shelfSection = workSections.find(({ id }) => id === "working");
  const shelfExpanded = expandedWorkSections.has("working");
  const shelfThreadIds = useMemo(
    () => new Set((shelfSection?.threads ?? []).map(({ conversation }) => conversation.id)),
    [shelfSection],
  );
  const shelfVisibleIds = useMemo(() => new Set((shelfSection?.threads ?? [])
    .filter(({ conversation }) => shelfExpanded || conversation.id === highlightedConversationId)
    .flatMap(({ conversation }) => {
      const watcher = nestedWork.watchersByParent.get(conversation.id);
      return watcher ? [conversation.id, watcher.conversation.id] : [conversation.id];
    })), [highlightedConversationId, nestedWork.watchersByParent, shelfExpanded, shelfSection]);
  const showProvider = useMemo(
    () => new Set(activityThreads.map(({ conversation }) => conversation.providerId)).size > 1,
    [activityThreads],
  );
  const workSearchActive = Boolean(query.trim());
  const [
    focusWorkIdentity,
    workFocusOrder,
    workIndexByIdentity,
    workNavigationOrder,
    renderedWorkConversationIds,
    renderedWorkItems,
    workStreamRef,
    workIndexTotalSize,
    updateWorkViewport,
    virtualizedWorkIndex,
    visibleWorkConversationIds,
    retainFocusedWorkItem,
    workItems,
    workOffsets,
    workItemSize,
  ] = useSidebarWorkIndex({
    activeConversationId: highlightedConversationId,
    compact,
    doneVisible,
    enabled: true,
    expandedSections: expandedWorkSections,
    groupToggles,
    liftedConversationId: groupDrag.liftedConversationId,
    motionEnabled: !reducedMotion,
    navigationRef,
    searchActive: workSearchActive,
    sections: listSections,
    watchersByParent: nestedWork.watchersByParent,
  });
  const profilesShown = regularProjects.length > 0;
  const emptyProfile = scope.profile !== null && scope.projectIds?.size === 0;
  useProfileSwitchMotion({
    sidebarRef,
    scrollerRef: navigationRef,
    streamRef: workStreamRef,
    shelfRef,
    swipeEnabled: profileSwipeEnabled && profilesShown,
    motionEnabled: !reducedMotion,
    scopeKey: scope.key,
    directionOf: (previousKey) => workScopeDirection(scopeOrder, parseStoredWorkScope(previousKey), scope.selection),
    onStep: stepScope,
  });
  useLayoutEffect(() => {
    dismissMenu("context-change");
    setRenaming(null);
    setRenameDraft("");
  }, [dismissMenu, scope.key]);
  useLayoutEffect(() => {
    groupDrag.layoutRef.current = {
      stream: workStreamRef.current,
      items: workItems,
      offsets: workOffsets,
      sizeOf: workItemSize,
    };
  }, [groupDrag.layoutRef, workItemSize, workItems, workOffsets, workStreamRef]);
  const groupHeadings = useWorkGroupHeadings({
    actions: groupActions,
    online: connectionStatus === "online",
    menu,
    menuAnchor,
    openMenu: (key, anchor) => {
      preview.close();
      setMenuAnchor(anchor);
      if (menu !== key) toggleMenu(key);
    },
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    conversations,
    projects: regularProjects,
    runs: snapshot?.runs ?? [],
    now: snoozeNow,
    items: workItems,
    renderedItems: renderedWorkItems,
    activeConversationId: view === "workspace" ? highlightedConversationId : null,
    drag: groupDrag,
    focusWorkIdentity,
    organize: { onPinConversation, onSettleConversation, onRestoreConversation, onSnoozeConversation },
  });
  useLayoutEffect(() => {
    if (conversationMenu && !visibleWorkConversationIds.has(conversationMenu) && !shelfVisibleIds.has(conversationMenu)) {
      dismissMenu("context-change");
    }
    if (renaming && !visibleWorkConversationIds.has(renaming) && !shelfVisibleIds.has(renaming)) {
      setRenaming(null);
      setRenameDraft("");
    }
  }, [
    conversationMenu,
    dismissMenu,
    renaming,
    shelfVisibleIds,
    visibleWorkConversationIds,
  ]);
  useLayoutEffect(() => {
    if (!virtualizedWorkIndex) return;
    if (conversationMenu && !renderedWorkConversationIds.has(conversationMenu) && !shelfVisibleIds.has(conversationMenu)) {
      dismissMenu("context-change");
    }
    if (renaming && !renderedWorkConversationIds.has(renaming) && !shelfVisibleIds.has(renaming)) {
      setRenaming(null);
      setRenameDraft("");
    }
  }, [
    conversationMenu,
    dismissMenu,
    renaming,
    renderedWorkConversationIds,
    shelfVisibleIds,
    virtualizedWorkIndex,
  ]);
  useLayoutEffect(() => {
    const conversationId = renameFocusRef.current;
    if (renaming || !conversationId) return;
    renameFocusRef.current = null;
    workConversationIdentities(conversationId).some((identity) => focusWorkIdentity(identity) || focusShelfIdentity(shelfRef.current, identity));
  }, [focusWorkIdentity, renaming]);
  useLayoutEffect(() => {
    const identity = workFocusIdentityRef.current;
    if (!identity) return;
    const focusedSectionId = identity.startsWith("section:")
      ? identity.slice("section:".length)
      : null;
    const focusedSection = focusedSectionId
      ? workSections.find((section) => section.id === focusedSectionId)
      : undefined;
    if (focusedSection?.threads.length) {
      workFocusConversationIdsRef.current = focusedSection.threads.map(
        ({ conversation }) => conversation.id,
      );
    }
    const currentIdentityIndex = workFocusOrder.indexOf(identity);
    if (currentIdentityIndex >= 0) workFocusIndexRef.current = currentIdentityIndex;
    const activeElement = document.activeElement;
    if (
      identity.startsWith("thread-actions:")
      && activeElement instanceof HTMLElement
      && activeElement.closest(".conversation-menu")
    ) return;
    if (
      activeElement instanceof HTMLElement
      && activeElement !== document.body
      && activeElement.isConnected
    ) return;
    const previousIndex = workFocusIndexRef.current;
    const focusedConversationId = workFocusConversationId(identity);
    const focusedConversationIds = focusedConversationId
      ? [focusedConversationId]
      : workFocusConversationIdsRef.current;
    const destinationThreadIdentity = focusedConversationIds
      .flatMap(workConversationIdentities)
      .find((candidate) => workIndexByIdentity.has(candidate));
    const destinationSection = focusedConversationIds
      .map((conversationId) => workSections.find((section) => (
        section.threads.some(({ conversation }) => conversation.id === conversationId)
      )))
      .find((section) => section !== undefined);
    const collapsedDestinationSection = destinationSection
      && COLLAPSIBLE_WORK_SECTIONS.has(destinationSection.id)
      && !workSearchActive
      && !expandedWorkSections.has(destinationSection.id)
      ? destinationSection
      : undefined;
    const currentItemIdentity = identity.startsWith("thread-actions:")
      ? `thread:${identity.slice("thread-actions:".length)}`
      : identity;
    const shelfIdentity = workIndexByIdentity.has(currentItemIdentity) || destinationThreadIdentity
      ? undefined
      : [
          currentItemIdentity,
          ...focusedConversationIds.flatMap(workConversationIdentities),
          ...(focusedConversationIds.some((conversationId) => shelfThreadIds.has(conversationId)) ? ["section:working"] : []),
        ].find((candidate) => focusShelfIdentity(shelfRef.current, candidate));
    if (shelfIdentity) {
      workFocusIdentityRef.current = shelfIdentity;
      workFocusIndexRef.current = null;
      return;
    }
    const fallbackIdentity = previousIndex === null
      ? undefined
      : workFocusOrder[Math.min(previousIndex, workFocusOrder.length - 1)];
    const targetIdentity = workIndexByIdentity.has(currentItemIdentity)
      ? currentItemIdentity
      : destinationThreadIdentity
        ? destinationThreadIdentity
        : collapsedDestinationSection
          ? `section:${collapsedDestinationSection.id}`
          : fallbackIdentity;
    if (targetIdentity && focusWorkIdentity(targetIdentity)) {
      workFocusIdentityRef.current = targetIdentity;
      const targetIndex = workFocusOrder.indexOf(targetIdentity);
      workFocusIndexRef.current = targetIndex >= 0 ? targetIndex : null;
      return;
    }
    sidebarRef.current
      ?.querySelector<HTMLInputElement>('input[type="search"]')
      ?.focus({ preventScroll: true });
    workFocusIdentityRef.current = null;
    workFocusIndexRef.current = null;
  }, [
    doneVisible,
    expandedWorkSections,
    focusWorkIdentity,
    shelfThreadIds,
    snoozeNow,
    workIndexByIdentity,
    workFocusOrder,
    workNavigationOrder,
    workSearchActive,
    workSections,
  ]);
  const visibleWorkCount = workSections.reduce(
    (count, section) => count + section.threads.length,
    0,
  );
  const activeRenameProject = renamingProject ? projectById.get(renamingProject) : undefined;

  const navigate = (nextView: AppView) => {
    onViewChange(nextView);
    onClose();
  };

  const activateConversation = (conversation: Conversation) => {
    onViewChange("workspace");
    onSelectConversation(conversation);
    onClose();
  };

  const undo = useSidebarUndo({
    settle: onSettleConversation,
    reopen: onRestoreConversation,
    snooze: onSnoozeConversation,
    unarchive: onUnarchiveConversation,
  }, {
    armed: !concealed && !(mobile && !open),
    scope: view,
    conversations: allConversations,
  });
  const undoFocusRef = useRef<string | null>(null);
  const undoFromNotice = (): void => {
    const conversationId = undo.action?.conversation.id ?? null;
    undoFocusRef.current = conversationId;
    undo.undo();
    window.setTimeout(() => {
      if (undoFocusRef.current === conversationId) undoFocusRef.current = null;
    }, SIDEBAR_UNDO_TIMEOUT_MS);
  };
  useLayoutEffect(() => {
    const conversationId = undoFocusRef.current;
    if (!conversationId || undo.action) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest(".sidebar-undo-notice")) {
      undoFocusRef.current = null;
      return;
    }
    if (workConversationIdentities(conversationId).some((identity) => focusWorkIdentity(identity) || focusShelfIdentity(shelfRef.current, identity))) {
      undoFocusRef.current = null;
    }
  }, [focusWorkIdentity, renderedWorkConversationIds, shelfVisibleIds, undo.action]);
  const settleConversation = (conversation: Conversation): void => {
    onSettleConversation(conversation);
    undo.record({ kind: "settle", conversation });
  };
  const reopenConversation = (conversation: Conversation): void => {
    onRestoreConversation(conversation);
    undo.record({ kind: "reopen", conversation });
  };
  const snoozeConversation = (conversation: Conversation, until: string | null): void => {
    onSnoozeConversation(conversation, until);
    if (until) undo.record({ kind: "snooze", conversation, until, previousSnoozedUntil: conversation.snoozedUntil ?? null });
  };
  const archiveConversation = (conversation: Conversation): void => {
    onArchiveConversation(conversation);
    undo.record({ kind: "archive", conversation });
  };
  const openConversationMenu = (conversation: Conversation, anchor: { x: number; y: number }, submenu?: "snooze"): void => {
    setMenuAnchor(anchor);
    setInitialSubmenu(submenu);
    if (conversationMenu !== conversation.id) toggleMenu(conversation.id);
  };

  const handleNavigationKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!isSidebarNavigationKey(event.key)) return;
    const eventTarget = event.target instanceof HTMLElement ? event.target : null;
    if (
      eventTarget?.matches("input, textarea, select")
      || eventTarget?.isContentEditable
    ) return;
    const focusOwner = eventTarget?.closest<HTMLElement>("[data-work-focus-id]");
    const identity = focusOwner?.dataset.workFocusId;
    const currentIndex = identity
      ? workNavigationOrder.indexOf(identity)
      : -1;
    const nextIndex = nextSidebarNavigationIndex(
      currentIndex,
      event.key,
      workNavigationOrder.length,
    );
    const nextIdentity = workNavigationOrder[nextIndex];
    if (!nextIdentity) return;
    event.preventDefault();
    focusWorkIdentity(nextIdentity);
    workFocusIdentityRef.current = nextIdentity;
    workFocusIndexRef.current = nextIndex;

  };

  const endProjectRename = (): void => {
    setRenamingProject(null);
    sidebarRef.current?.querySelector<HTMLElement>(".project-scope-trigger")?.focus({ preventScroll: true });
  };

  const startProjectRename = (project: Project) => {
    dismissMenu("context-change");
    setProjectRenameDraft(project.name);
    setRenamingProject(project.id);
  };

  const projectActions = (project: Project) => {
    const running = snapshot?.runs.some((run) => (
      run.projectId === project.id
      && (run.status === "running" || run.status === "waiting")
    )) ?? false;
    const detached = snapshot?.conversations.some((conversation) => (
      conversation.projectId === project.id
      && detachedConversationIds.has(conversation.id)
    )) ?? false;
    return (
      <div
        ref={(node) => setMenuPopover(`:${project.id}`, node)}
        id={`project-actions-${project.id}`}
        data-project-menu-id={project.id}
        className="project-menu"
        role="menu"
        aria-label={`Project actions for ${project.name}`}
        onKeyDown={navigateMenuItems}
      >
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => { dismissMenu("selection"); onCreateConversation(project); }}><SquarePen size={14} />New chat in {project.name}</button>
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => { dismissMenu("selection"); onOpenProject(project); }}><FolderOpen size={14} />Open folder</button>
        {onOpenProjectSettings && <button type="button" role="menuitem" tabIndex={-1} onClick={() => { dismissMenu("context-change"); onOpenProjectSettings(project); }}><Settings size={14} />Project settings</button>}
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => startProjectRename(project)}><Pencil size={14} />Rename</button>
        <div role="separator" />
        <div role="group" aria-label="Grouping behavior">
          <button
            type="button"
            role="menuitemradio"
            tabIndex={-1}
            aria-checked={project.groupingMode === null}
            onClick={() => { dismissMenu("selection"); onSetProjectGrouping(project, null); }}
          >
            <span className="menu-check">{project.groupingMode === null && <Check size={14} aria-hidden="true" />}</span>
            Use global ({groupingLabel(globalGrouping)})
          </button>
          {(["repository", "repository-path", "separate"] as const).map((mode) => (
            <button
              type="button"
              role="menuitemradio"
              tabIndex={-1}
              aria-checked={project.groupingMode === mode}
              onClick={() => { dismissMenu("selection"); onSetProjectGrouping(project, mode); }}
              key={mode}
            >
              <span className="menu-check">{project.groupingMode === mode && <Check size={14} aria-hidden="true" />}</span>
              {groupingLabel(mode)}
            </button>
          ))}
        </div>
        <div role="separator" />
        <div role="group" aria-label="Repository display limit">
          {projectRepositoryLimitChoices(project.gitRepositoryLimit).map((limit) => (
            <button
              type="button"
              role="menuitemradio"
              tabIndex={-1}
              aria-checked={project.gitRepositoryLimit === limit}
              onClick={() => {
                dismissMenu("selection");
                onSetProjectGitRepositoryLimit(project, limit);
              }}
              key={limit}
            >
              <span className="menu-check">
                {project.gitRepositoryLimit === limit && <Check size={14} aria-hidden="true" />}
              </span>
              Show up to {limit} repositories
            </button>
          ))}
        </div>
        <div role="separator" />
        <HintButton
          role="menuitem"
          tabIndex={-1}
          className="is-danger"
          aria-disabled={running || detached || undefined}
          hint={detached
            ? "Return this project's detached chats before removing it."
            : running ? "Stop this project's running work before removing it." : undefined}
          onClick={() => {
            if (running || detached) return;
            dismissMenu("selection");
            onRemoveProject(project);
          }}
        >
          <Trash2 size={14} />Remove project
        </HintButton>
      </div>
    );
  };

  const conversationActions = (conversation: Conversation) => {
    if (!ConversationActionsMenu) return null;
    const thread = ownThreadViewsById.get(conversation.id)
      ?? sidebarThreadView(conversation, snapshot?.activeConversationId ?? null);
    const nested = nestedWork.watchersByParent.size > 0
      && [...nestedWork.watchersByParent.values()].some((watcher) => watcher.conversation.id === conversation.id);
    return (
      <ConversationActionsMenu
        anchor={menuAnchor}
        groupMenu={nested ? undefined : groupHeadings.chatMenu(conversation)}
        initialSubmenu={initialSubmenu}
        projectPath={projectById.get(conversation.projectId)?.path}
        onMarkUnread={onMarkConversationUnread ? () => onMarkConversationUnread(conversation) : undefined}
        onRegenerateTitle={onRegenerateConversationTitle ? () => onRegenerateConversationTitle(conversation) : undefined}
        onProjectSettings={onOpenProjectSettings && projectById.has(conversation.projectId)
          ? () => onOpenProjectSettings(projectById.get(conversation.projectId)!) : undefined}
        activeConversationId={snapshot?.activeConversationId ?? null}
        activity
        conversation={conversation}
        detachedChatLimitReached={detachedChatLimitReached}
        isDetached={detachedConversationIds.has(conversation.id)}
        runs={snapshot?.runs ?? []}
        splitConversationIds={splitConversationIds}
        splitViewFull={splitViewFull}
        thread={thread}
        onAcknowledgeRun={onAcknowledgeRun}
        onArchiveConversation={archiveConversation}
        onCloseConversationSplit={onCloseConversationSplit}
        onDeleteConversation={onDeleteConversation}
        onDismiss={dismissMenu}
        onDismissRun={onDismissRun}
        onOpenConversationInSplit={onOpenConversationInSplit}
        onOpenConversationInWindow={onOpenConversationInWindow}
        onPinConversation={onPinConversation}
        onRestoreConversation={reopenConversation}
        onSetPopover={(node) => setMenuPopover(conversation.id, node)}
        onSettleConversation={settleConversation}
        onSnoozeConversation={snoozeConversation}
        onStartRename={() => {
          renameOriginalRef.current = conversation.title;
          setRenameDraft(conversation.title);
          setRenaming(conversation.id);
        }}
      />
    );
  };

  const endRename = (conversation: Conversation, save: boolean, refocus: boolean): void => {
    const title = renameDraft.trim();
    if (save && title && title !== renameOriginalRef.current) onRenameConversation(conversation, title);
    if (refocus) renameFocusRef.current = conversation.id;
    setRenaming(null);
  };

  const renameForm = (conversation: Conversation) => (
    <form
      className="conversation-rename"
      onSubmit={(event) => {
        event.preventDefault();
        endRename(conversation, true, true);
      }}
    >
      <input
        value={renameDraft}
        maxLength={120}
        autoFocus
        data-work-focus-id={`thread:${conversation.id}`}
        aria-label={`Rename ${conversation.title}`}
        onChange={(event) => setRenameDraft(event.target.value)}
        onBlur={(event) => {
          if (!document.hasFocus() || document.activeElement === event.currentTarget) return;
          endRename(conversation, true, false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault(); event.stopPropagation();
          endRename(conversation, false, true);
        }}
      />
    </form>
  );

  const rowContext: ActivityRowContext = {
    view,
    highlightedConversationId,
    activeConversationId,
    conversations: allConversations,
    threadViewsById,
    projectById,
    providerLabel: (conversation) => snapshot?.settings.providerIdentityLabels[conversation.providerId]
      ?? agentRequestProviderName(conversation.providerId),
    showProvider,
    detachedConversationIds,
    splitConversationIds,
    runs: snapshot?.runs ?? [],
    topLevelWatchers: nestedWork.topLevelWatchers,
    runningSubagents,
    snoozeNow,
    conversationMenu,
    renaming,
    preview,
    renameForm,
    conversationActions,
    setMenuTrigger,
    openMenu: openConversationMenu,
    activate: activateConversation,
    settle: settleConversation,
    reopen: reopenConversation,
    listDrag: Boolean(groupActions),
  };

  const watcherRow = (watcher: Conversation, parentId: string, position: number, setSize: number): React.JSX.Element => {
    const model = threadViewsById.get(watcher.id);
    const isDetached = detachedConversationIds.has(watcher.id);
    return (
      <WatcherWorkRow
        conversation={watcher}
        parentTitle={threadViewsById.get(parentId)?.conversation.title ?? "this chat"}
        link={watcherLinks?.find(({ watcherConversationId }) => watcherConversationId === watcher.id)}
        position={position}
        setSize={setSize}
        active={highlightedConversationId === watcher.id && view === "workspace"}
        statusLabel={statusLabels[model?.status ?? "idle"]}
        menu={{
          open: conversationMenu === watcher.id,
          actions: conversationMenu === watcher.id ? conversationActions(watcher) : null,
          renameForm: renaming === watcher.id ? renameForm(watcher) : null,
          triggerRef: (node) => setMenuTrigger(watcher.id, node),
          onOpen: (anchor) => {
            preview.close();
            openConversationMenu(watcher, anchor);
          },
          onPointerDown: view === "workspace" && !isDetached && watcher.archivedAt === null
            ? (event) => startChatDrag(event, { conversationId: watcher.id, title: watcher.title }, preview.close)
            : undefined,
        }}
        onActivate={activateConversation}
      />
    );
  };

  const renderShelfThreads = (threads: readonly SidebarThreadView[]): React.JSX.Element[] => {
    const setSize = threads.reduce((count, { conversation }) => (
      count + (nestedWork.watchersByParent.has(conversation.id) ? 2 : 1)
    ), 0);
    let position = 0;
    return threads.map(({ conversation }) => {
      const watcher = nestedWork.watchersByParent.get(conversation.id);
      position += 1;
      const rowPosition = position;
      if (watcher) position += 1;
      return (
        <Fragment key={conversation.id}>
          <ActivityThreadRow conversation={conversation} position={rowPosition} setSize={setSize} sectionId="working" context={rowContext} />
          {watcher && watcherRow(watcher.conversation, conversation.id, rowPosition + 1, setSize)}
        </Fragment>
      );
    });
  };

  const liftedThread = groupDrag.liftedConversationId
    ? threadViewsById.get(groupDrag.liftedConversationId)
    : undefined;

  const toggleWorkSection = (sectionId: SidebarWorkSectionId): void => {
    dismissMenu("context-change");
    setExpandedWorkSections((current) => {
      const next = new Set(current);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const renderWorkIndexItem = (item: WorkIndexItem): React.JSX.Element => {
    if (item.kind === "thread") {
      const row = item.lifted
        ? <div className="work-drag-gap" data-work-drag-gap="" style={{ height: (compact ? WORK_ROW_COMPACT_HEIGHT : WORK_ROW_HEIGHT) - 2 }} />
        : (
          <ActivityThreadRow
            conversation={item.conversation}
            position={item.position}
            setSize={visibleWorkConversationIds.size}
            sectionId={item.sectionId}
            context={rowContext}
          />
        );
      return item.member ? groupHeadings.member(item.member, false, row) : row;
    }
    if (item.kind === "watcher") {
      const row = watcherRow(item.conversation, item.parentId, item.position, visibleWorkConversationIds.size);
      return item.member ? groupHeadings.member(item.member, true, row) : row;
    }
    if (item.kind === "group") return groupHeadings.heading(item);
    if (item.kind === "show-more") {
      return (
        <WorkShowMore
          id={item.id}
          remaining={item.remaining}
          onShowMore={() => setDoneVisible((current) => ({
            ...current,
            [item.sectionId]: current[item.sectionId] + WORK_DONE_PAGE_SIZE,
          }))}
        />
      );
    }
    return (
      <WorkSectionHeading
        section={item.section}
        expanded={item.expanded}
        disclosure={item.disclosure}
        onToggle={() => toggleWorkSection(item.section.id)}
      />
    );
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close navigation"
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        className={clsx("sidebar-scrim", open && "is-open")}
        onClick={onClose}
      />
      <div className="window-drag-strip sidebar-drawer-drag-strip drag-region" aria-hidden="true" />
      <aside
        ref={sidebarRef}
        className={clsx(
          "sidebar", open && "is-open", compact && "is-compact",
          layoutWidth <= 255 && "is-narrow", layoutWidth >= 335 && "is-wide",
          "sidebar-mode-activity",
        )}
        aria-label="Project navigation"
        aria-hidden={concealed || (mobile && !open) ? true : undefined}
        inert={concealed || (mobile && !open) ? true : undefined}
        onFocusCapture={(event) => {
          const target = event.target instanceof HTMLElement ? event.target : null;
          const focusOwner = target?.closest<HTMLElement>(
            "[data-work-focus-id], [data-work-focus-owner]",
          );
          const identity = focusOwner?.dataset.workFocusId
            ?? focusOwner?.dataset.workFocusOwner
            ?? null;
          workFocusIdentityRef.current = identity;
          if (!identity) {
            workFocusIndexRef.current = null;
            workFocusConversationIdsRef.current = [];
            return;
          }
          const focusedConversationId = workFocusConversationId(identity);
          const focusedSectionId = identity.startsWith("section:")
            ? identity.slice("section:".length)
            : null;
          workFocusConversationIdsRef.current = focusedConversationId
            ? [focusedConversationId]
            : workSections.find((section) => section.id === focusedSectionId)
              ?.threads.map(({ conversation }) => conversation.id) ?? [];
          const identityIndex = workFocusOrder.indexOf(identity);
          workFocusIndexRef.current = identityIndex >= 0 ? identityIndex : null;
        }}
      >
        <SidebarAurora moving={!reducedMotion && (!mobile || open) && auroraActivity !== "idle"} activity={auroraActivity} />
        {profilesShown && <ProfileLabelPill scope={scope} />}
        <div className="window-drag-strip drag-region" aria-hidden="true" />
        <div className="sidebar-brand drag-region">
          {preview.preview}
          <button type="button" className="brand-lockup no-drag" aria-label="Start a new chat" onClick={onOpenHome}>
            <span className="brand-logo" aria-hidden="true" />
            <span className="brand-name">Inertia</span>
          </button>
          <IconButton label="Close navigation" className="mobile-close no-drag" onClick={onClose}><X size={16} /></IconButton>
        </div>

        <div className="sidebar-primary-row">
          <button type="button" className="sidebar-primary-action" aria-describedby={newChatShortcut ? newChatShortcutId : undefined} aria-haspopup={regularProjects.length !== 1 ? "dialog" : undefined} disabled={connectionStatus !== "online"} onClick={(event) => {
            if (regularProjects.length > 1 && !event.shiftKey) { onChooseNewChatProject(); return; }
            const target = regularProjects.find((project) => project.id === workScope.currentProjectId) ?? regularProjects[0];
            if (target) onCreateConversation(target); else onChooseNewChatProject();
          }}>
            <SquarePen size={16} aria-hidden="true" />
            <span>New chat</span>
            {newChatShortcut && <kbd id={newChatShortcutId} aria-hidden="true">{newChatShortcut}</kbd>}
          </button>
          <IconButton label="New duo" className="multi-spawn-button" disabled={connectionStatus !== "online" || !regularProjects.length} onFocus={() => void loadMultiSpawnDialog()} onPointerDown={() => void loadMultiSpawnDialog()} onPointerEnter={() => void loadMultiSpawnDialog()} onClick={onOpenMultiSpawn}><Columns2 size={16} /></IconButton>
        </div>
        <div className="sidebar-project-navigation sidebar-search-row">
          <div className="sidebar-search-wrap">
            <Search size={16} aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search projects and conversations" placeholder="Search" type="search" />
            {query && <IconButton label="Clear search" className="search-clear" onClick={() => setQuery("")}><X size={14} /></IconButton>}
          </div>
          <ProjectScopePicker projects={regularProjects} selectedId={scope.project?.id ?? null} onSelect={(projectId) => selectScope(projectId ? { kind: "project", projectId } : ALL_PROJECTS)} onAdd={onImportProject} disabled={busy || connectionStatus !== "online"}
            onCustomize={connectionStatus === "online" ? onUpdateProjectAppearance : undefined} onOpenSettings={onOpenProjectSettings} onManage={(project, trigger) => {
              setMenuTrigger(`:${project.id}`, trigger);
              toggleMenu(`:${project.id}`);
            }} />
          {projectMenu && projectById.get(projectMenu) && <div className="sidebar-scope-actions">{projectActions(projectById.get(projectMenu)!)}</div>}
        </div>

        {activeRenameProject && (
          <form
            className="sidebar-project-rename"
            onSubmit={(event) => {
              event.preventDefault();
              if (projectRenameDraft.trim()) onRenameProject(activeRenameProject, projectRenameDraft.trim());
              endProjectRename();
            }}
          >
            <label htmlFor="sidebar-project-rename" className="visually-hidden">Rename project</label>
            <span>
              <input id="sidebar-project-rename" value={projectRenameDraft} autoFocus maxLength={80} onChange={(event) => setProjectRenameDraft(event.target.value)} onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault(); event.stopPropagation();
                endProjectRename();
              }} />
              <button type="submit">Save</button>
            </span>
          </form>
        )}

        <div className="project-list" ref={navigationRef} onKeyDown={handleNavigationKeyDown} onScroll={updateWorkViewport} role="list" aria-label="Work">
          {!snapshot && <div className="sidebar-loading"><LoadingMark label="Loading projects" /></div>}
          {snapshot && (
            <div
              ref={workStreamRef}
              className={clsx(
                "activity-thread-stream",
                virtualizedWorkIndex && "is-virtualized",
              )}
              data-work-index-virtualized={virtualizedWorkIndex ? "true" : "false"}
              style={virtualizedWorkIndex ? {
                height: `${workIndexTotalSize}px`,
              } : undefined}
            >
              {visibleWorkCount === 0 && (
                <div className="sidebar-empty">
                  <span>{query ? "No matching work" : regularProjects.length === 0 ? "No projects yet"
                    : emptyProfile ? `No projects in ${scope.name} yet`
                      : scope.name ? `No work in ${scope.name}` : "No work yet"}</span>
                  {emptyProfile && !query && <span>Double-click the profile below to choose its projects.</span>}
                </div>
              )}
              {renderedWorkItems.map((rendered) => {
                if (!virtualizedWorkIndex) {
                  return (
                    <div className="work-index-static-item" key={rendered.item.id}>
                      {renderWorkIndexItem(rendered.item)}
                    </div>
                  );
                }
                const start = rendered.start
                  ?? rendered.index * (compact ? WORK_ROW_COMPACT_HEIGHT : WORK_ROW_HEIGHT);
                return (
                  <div
                    className="work-index-virtual-item"
                    key={rendered.item.id}
                    style={{ transform: `translateY(${start}px)` }}
                    onFocusCapture={() => retainFocusedWorkItem(rendered.item.id)}
                  >
                    {renderWorkIndexItem(rendered.item)}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {liftedThread && (
          <div ref={groupDrag.liftRef} className="work-drag-lift" aria-hidden="true" inert>
            <div className={clsx("work-drag-lift-row", groupDrag.liftMember && "is-member")}>
              <ActivityThreadRow
                conversation={liftedThread.conversation}
                position={1}
                setSize={1}
                sectionId="recent"
                context={rowContext}
              />
            </div>
          </div>
        )}

        {shelfSection && (
          <WorkingShelf
            section={shelfSection}
            expanded={shelfExpanded}
            highlightedConversationId={view === "workspace" ? highlightedConversationId : null}
            shelfRef={shelfRef}
            onToggle={() => toggleWorkSection("working")}
            renderThreads={renderShelfThreads}
          />
        )}

        <SidebarFooter
          view={view}
          tasksNeedYou={tasksNeedYou}
          tasksShortcut={tasksShortcut}
          settingsShortcut={settingsShortcut}
          dailyWorkOpen={dailyWorkOpen}
          appUpdate={appUpdate}
          updateEverything={updateEverything}
          snapshot={snapshot}
          profileRow={profilesShown && (
            <ProfileChipRow
              scope={scope}
              profiles={profiles}
              projects={snapshot?.projects ?? []}
              rollups={profileRollups}
              disabled={busy || connectionStatus !== "online"}
              shortcutLabel={profileShortcutLabel}
              actions={profileActions}
              onSelect={selectScope}
            />
          )}
          undoNotice={<SidebarUndoNotice action={undo.action} onUndo={undoFromNotice} onHold={undo.hold} />}
          onNavigate={navigate}
          onOpenDailyWork={onOpenDailyWork}
          onClose={onClose}
          onOpenAgentSettings={onOpenAgentSettings}
        />
      </aside>
    </>
  );
}

export const Sidebar = memo(SidebarView);
Sidebar.displayName = "Sidebar";
