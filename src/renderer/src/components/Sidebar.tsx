import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { Conversation, Project } from "@shared/contracts";
import type { AppView } from "../appView";
import { useDismissibleMenu } from "../hooks/useDismissibleMenu";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { useSidebarGroupDrag } from "../hooks/useSidebarGroupDrag";
import {
  COLLAPSIBLE_WORK_SECTIONS,
  INITIAL_WORK_PAGES,
  WORK_PAGE_SIZE,
  useSidebarWorkIndex,
} from "../hooks/useSidebarWorkIndex";
import { useSnoozeClock } from "../hooks/useSnoozeClock";
import { focusModalOnAnimationFrame, trapModalFocus } from "../utils/modalFocus";
import { listedThreadViews } from "../utils/sidebarListing";
import type { SidebarWorkSectionId } from "../utils/sidebarModel";
import { useSidebarChatReveal } from "../utils/sidebarRequests";
import { windowWaitingRequests } from "../utils/waitingRequests";
import { ALL_PROJECTS, workScopeIncludes } from "../utils/workScope";
import type { ActivityRowContext } from "./sidebar/ActivityThreadRow";
import { ProjectActionsMenu } from "./sidebar/ProjectActionsMenu";
import { SidebarAurora } from "./sidebar/SidebarAurora";
import { sidebarAuroraActivity } from "./sidebar/sidebarAuroraActivity";
import { EMPTY_DETACHED_CONVERSATION_IDS } from "./sidebar/SidebarConversationMarks";
import { SidebarFooter } from "./sidebar/SidebarFooter";
import { useSidebarGroupActions } from "./sidebar/SidebarGroupActions";
import { useSidebarGroupToggles } from "./sidebar/sidebarGroupToggles";
import { SidebarHeader } from "./sidebar/SidebarHeader";
import { SidebarMatchesElsewhere } from "./sidebar/SidebarMatchesElsewhere";
import { useSidebarProfiles } from "./sidebar/SidebarProfiles";
import type { SidebarProps } from "./sidebar/SidebarProps";
import { tasksNeedingYou } from "./sidebar/sidebarTaskCount";
import { SidebarWorkEmpty } from "./sidebar/SidebarWorkEmpty";
import { SidebarWorkList } from "./sidebar/SidebarWorkList";
import { useConversationRowActions } from "./sidebar/useConversationRowActions";
import { useSidebarOrganize } from "./sidebar/useSidebarOrganize";
import { useSidebarProfileRow } from "./sidebar/useSidebarProfileRow";
import { useSidebarSections, useSidebarThreads } from "./sidebar/useSidebarWorkModel";
import { useThreadPreview } from "./sidebar/useThreadPreview";
import { useWorkFocusRetention } from "./sidebar/useWorkFocusRetention";
import { isWorkGroupMenu, useWorkGroupHeadings } from "./sidebar/useWorkGroupHeadings";
import "./sidebar/thread-actions.css";
import "./sidebar/workspace-navigation.css";

const WORK_SECTIONS_STORAGE_KEY = "inertia:sidebar:work-sections:v1";

function storedExpandedSections(): Set<SidebarWorkSectionId> {
  try {
    const stored = (window.localStorage.getItem(WORK_SECTIONS_STORAGE_KEY) ?? "").split(",");
    return new Set([...COLLAPSIBLE_WORK_SECTIONS].filter((section) => stored.includes(section)));
  } catch {
    return new Set();
  }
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
  onViewChange,
  onOpenHome,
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
}: SidebarProps): React.JSX.Element {
  const { workScope } = useSidebarProfiles();
  const { scope } = workScope;
  const online = connectionStatus === "online";
  const [search, setSearch] = useState<string | null>(null);
  const query = search ?? "";
  const { menu, toggleMenu, dismissMenu, setMenuTrigger, setMenuPopover } = useDismissibleMenu<string>();
  const projectMenu = menu?.[0] === ":" ? menu.slice(1) : null;
  const conversationMenu = projectMenu || isWorkGroupMenu(menu) ? null : menu;
  const groupToggles = useSidebarGroupToggles();
  const groupActions = useSidebarGroupActions();
  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const [pages, setPages] = useState(INITIAL_WORK_PAGES);
  const [expandedSections, setExpandedSections] = useState(storedExpandedSections);
  const threads = useSidebarThreads(snapshot);
  const {
    allConversations,
    conversations,
    highlightedConversationId,
    projectById,
    regularProjects,
    threadViewsById,
  } = threads;
  useSidebarChatReveal((conversationId) => {
    const chat = conversations.find(({ id }) => id === conversationId);
    if (!chat) return;
    if (!workScopeIncludes(scope, chat.projectId)) workScope.select(ALL_PROJECTS);
    setSearch(null);
  });
  const snoozeNow = useSnoozeClock(conversations);
  const sidebarRef = useRef<HTMLElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const mobile = useMediaQuery("(max-width: 760px)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hidden = concealed || (mobile && !open);
  useNativePreviewSuspension(Boolean(conversationMenu || projectMenu || (mobile && open)));
  const compact = snapshot?.settings.compactSidebar ?? false;

  useEffect(() => setPages(INITIAL_WORK_PAGES), [query]);
  useEffect(() => {
    try {
      window.localStorage.setItem(WORK_SECTIONS_STORAGE_KEY, [...expandedSections].join(","));
    } catch {
      return;
    }
  }, [expandedSections]);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!mobile || !open) return;
    const sidebar = sidebarRef.current;
    const restoreFocus = focusModalOnAnimationFrame(() => (
      sidebar?.querySelector<HTMLElement>('[aria-label="Close navigation"]')?.focus({ preventScroll: true })
    ));
    const onKeyDown = (event: KeyboardEvent): void => {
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

  const auroraActivity = useMemo(() => sidebarAuroraActivity(listedThreadViews(conversations, threadViewsById)), [conversations, threadViewsById]);
  const tasksNeedYou = useMemo(() => tasksNeedingYou({
    todos: snapshot?.todos,
    conversations: allConversations,
    threadViews: threads.taskThreadViewsById,
    projectIds: scope.projectIds,
    now: Date.now(),
  }), [allConversations, scope.projectIds, snapshot?.todos, threads.taskThreadViewsById]);
  const groupDrag = useSidebarGroupDrag({
    enabled: Boolean(groupActions) && online,
    canStart: () => !streamRef.current?.getAnimations?.().length,
    motionEnabled: !reducedMotion,
    sidebarRef,
    navigationRef,
    conversation: (conversationId) => threadViewsById.get(conversationId)?.conversation,
    commit: (conversation, target) => groupActions?.set(
      conversation,
      target.group,
      target.group ? { beforeConversationId: target.beforeConversationId } : undefined,
    ) ?? Promise.resolve(),
  });
  const preview = useThreadPreview(conversations, threads.projects, Boolean(menu) || groupDrag.active);
  const { nested, sections, lookalikes, matchesElsewhere } = useSidebarSections({
    conversations,
    threadViewsById,
    projectById,
    providerLabel: threads.providerLabel,
    scope,
    query,
    groupPreview: groupDrag.preview,
    dragging: groupDrag.active,
    watchers: snapshot?.watchers,
    now: snoozeNow,
  });
  const searchActive = Boolean(query.trim());
  const {
    items,
    offsets,
    itemSize,
    totalSize,
    virtualized,
    renderedItems,
    renderedConversationIds,
    listedConversationIds,
    focusOrder,
    navigationOrder,
    indexByIdentity,
    focusIdentity,
    retainFocusedItem,
    updateViewport,
  } = useSidebarWorkIndex({
    activeConversationId: highlightedConversationId,
    compact,
    pages,
    enabled: true,
    expandedSections,
    groupToggles,
    liftedConversationId: groupDrag.liftedConversationId,
    motionEnabled: !reducedMotion,
    navigationRef,
    searchActive,
    sections,
    streamRef,
    watchersByParent: nested.watchersByParent,
  });
  const profileRow = useSidebarProfileRow({
    sidebarRef,
    scrollerRef: navigationRef,
    streamRef,
    shown: regularProjects.length > 0,
    conversations,
    threadViews: threadViewsById,
    now: snoozeNow,
    motionEnabled: !reducedMotion,
    disabled: busy || !online,
    onSwitch: () => {
      dismissMenu("context-change");
      groupDrag.cancel();
    },
  });
  useLayoutEffect(() => {
    groupDrag.layoutRef.current = { stream: streamRef.current, items, offsets, sizeOf: itemSize };
  }, [groupDrag.layoutRef, itemSize, items, offsets]);
  const organize = useSidebarOrganize({
    handlers: {
      onSettleConversation,
      onRestoreConversation,
      onSnoozeConversation,
      onArchiveConversation,
      onUnarchiveConversation,
    },
    armed: !hidden,
    scope: view,
    conversations: allConversations,
    renderedConversationIds,
    focusIdentity,
  });
  const rowActions = useConversationRowActions({
    snapshot,
    handlers: {
      detachedChatLimitReached,
      splitConversationIds,
      splitViewFull,
      onAcknowledgeRun,
      onCloseConversationSplit,
      onDeleteConversation,
      onDismissRun,
      onMarkConversationUnread,
      onOpenConversationInSplit,
      onOpenConversationInWindow,
      onOpenProjectSettings,
      onPinConversation,
      onRegenerateConversationTitle,
      onRenameConversation,
    },
    organize,
    conversationMenu,
    toggleMenu,
    dismissMenu,
    setMenuPopover,
    ownThreadViewsById: threads.ownThreadViewsById,
    projectById,
    detachedConversationIds,
    listedConversationIds,
    renderedConversationIds,
    focusIdentity,
  });
  const groupHeadings = useWorkGroupHeadings({
    actions: groupActions,
    online,
    hidden,
    menu,
    menuAnchor: rowActions.menuAnchor,
    openMenu: (key, anchor) => {
      preview.close();
      rowActions.setMenuAnchor(anchor);
      if (menu !== key) toggleMenu(key);
    },
    dismissMenu,
    setMenuTrigger,
    setMenuPopover,
    conversations,
    projects: threads.projects,
    runs: snapshot?.runs ?? [],
    now: snoozeNow,
    items,
    renderedItems,
    activeConversationId: view === "workspace" ? highlightedConversationId : null,
    drag: groupDrag,
    focusWorkIdentity: focusIdentity,
  });
  const focus = useWorkFocusRetention({
    sidebarRef,
    sections,
    focusOrder,
    navigationOrder,
    indexByIdentity,
    focusIdentity,
    searchActive,
    expandedSections,
  });

  const navigate = (nextView: AppView): void => {
    onViewChange(nextView);
    onClose();
  };
  const rowContext: ActivityRowContext = {
    view,
    highlightedConversationId,
    activeConversationId: threads.activeConversationId,
    conversations: allConversations,
    threadViewsById,
    projectById,
    providerLabel: threads.providerLabel,
    lookalikes,
    delegatedRequests: threads.delegatedRequests,
    waiting: windowWaitingRequests,
    detachedConversationIds,
    splitConversationIds,
    runs: snapshot?.runs ?? [],
    topLevelWatchers: nested.topLevelWatchers,
    runningSubagents: threads.runningSubagents,
    snoozeNow,
    conversationMenu,
    renaming: rowActions.renaming,
    preview,
    renameForm: rowActions.renameForm,
    conversationActions: (conversation) => rowActions.actionsMenu(conversation, groupHeadings.siblings(conversation)),
    setMenuTrigger,
    openMenu: rowActions.openMenu,
    activate: (conversation: Conversation) => {
      onViewChange("workspace");
      onSelectConversation(conversation);
      onClose();
    },
    settle: organize.settle,
    reopen: organize.reopen,
    listDrag: Boolean(groupActions),
  };
  const menuProject = projectMenu ? projectById.get(projectMenu) : undefined;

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
          "sidebar",
          open && "is-open",
          compact && "is-compact",
          groupDrag.active && "is-chat-dragging",
          layoutWidth <= 255 && "is-narrow",
          layoutWidth >= 335 && "is-wide",
          "sidebar-mode-activity",
        )}
        aria-label="Project navigation"
        aria-hidden={hidden ? true : undefined}
        inert={hidden ? true : undefined}
        onFocusCapture={focus.onFocusCapture}
      >
        <SidebarAurora moving={!reducedMotion && (!mobile || open) && auroraActivity !== "idle"} activity={auroraActivity} />
        {profileRow.pill}
        <div className="window-drag-strip drag-region" aria-hidden="true" />
        <SidebarHeader
          online={online}
          busy={busy}
          projects={regularProjects}
          newChatProjectId={workScope.currentProjectId}
          scopeProjectId={scope.project?.id ?? null}
          search={search}
          newChatShortcut={newChatShortcut}
          preview={preview.preview}
          renamingProject={renamingProject ? projectById.get(renamingProject) : undefined}
          projectMenu={menuProject && (
            <ProjectActionsMenu
              key={menuProject.id}
              project={menuProject}
              globalGrouping={snapshot?.settings.projectGrouping ?? "separate"}
              running={snapshot?.runs.some((run) => (
                run.projectId === menuProject.id && (run.status === "running" || run.status === "waiting")
              )) ?? false}
              detached={allConversations.some((conversation) => (
                conversation.projectId === menuProject.id && detachedConversationIds.has(conversation.id)
              ))}
              setPopover={(node) => setMenuPopover(`:${menuProject.id}`, node)}
              onDismiss={dismissMenu}
              onCreateConversation={onCreateConversation}
              onOpenProject={onOpenProject}
              onOpenProjectSettings={onOpenProjectSettings}
              onStartRename={(project: Project) => {
                dismissMenu("context-change");
                setRenamingProject(project.id);
              }}
              onSetProjectGrouping={onSetProjectGrouping}
              onSetProjectGitRepositoryLimit={onSetProjectGitRepositoryLimit}
              onRemoveProject={onRemoveProject}
            />
          )}
          onSearchChange={setSearch}
          onOpenHome={onOpenHome}
          onClose={onClose}
          onCreateConversation={() => onCreateConversation()}
          onChooseNewChatProject={onChooseNewChatProject}
          onOpenMultiSpawn={onOpenMultiSpawn}
          onImportProject={onImportProject}
          onSelectProject={(projectId) => workScope.select(projectId ? { kind: "project", projectId } : ALL_PROJECTS)}
          onManageProject={(project, trigger) => {
            setMenuTrigger(`:${project.id}`, trigger);
            toggleMenu(`:${project.id}`);
          }}
          onRenameProject={onRenameProject}
          onEndProjectRename={() => setRenamingProject(null)}
          onUpdateProjectAppearance={onUpdateProjectAppearance}
          onOpenProjectSettings={onOpenProjectSettings}
        />
        <SidebarWorkList
          loaded={snapshot !== null}
          compact={compact}
          navigationRef={navigationRef}
          streamRef={streamRef}
          virtualized={virtualized}
          totalSize={totalSize}
          renderedItems={renderedItems}
          setSize={listedConversationIds.size}
          empty={items.length === 0 && (
            <SidebarWorkEmpty searching={Boolean(query)} hasProjects={regularProjects.length > 0} scope={scope} />
          )}
          rowContext={rowContext}
          watcherLinks={snapshot?.watchers}
          groups={groupHeadings}
          drag={groupDrag}
          onKeyDown={focus.onNavigationKeyDown}
          onScroll={updateViewport}
          onRetainFocus={retainFocusedItem}
          onShowMore={(sectionId) => setPages((current) => ({
            ...current,
            [sectionId]: current[sectionId] + WORK_PAGE_SIZE,
          }))}
          onToggleSection={(sectionId) => {
            dismissMenu("context-change");
            setExpandedSections((current) => {
              const next = new Set(current);
              if (!next.delete(sectionId)) next.add(sectionId);
              return next;
            });
          }}
        />
        {matchesElsewhere && (
          <SidebarMatchesElsewhere
            scope={scope}
            onSearchAll={() => {
              workScope.select(ALL_PROJECTS);
              sidebarRef.current?.querySelector<HTMLElement>("[data-sidebar-focus-fallback]")?.focus({ preventScroll: true });
            }}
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
          profileRow={profileRow.row}
          undoNotice={organize.notice}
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
