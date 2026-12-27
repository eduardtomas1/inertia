import {
  Bookmark,
  ChevronRight,
  CircleHelp,
  CloudDownload,
  CloudUpload,
  Eye,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Gift,
  Group,
  Layers,
  ListTodo,
  MessageSquare,
  PanelBottom,
  PictureInPicture2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
  X,
} from "lucide-react";
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { Conversation, ConversationShell, Project, WorkspaceRun } from "@shared/contracts";
import { isListedConversation } from "@shared/conversation-listing";
import { MESSAGE_SEARCH_QUERY_MAX, type MessageSearchHit } from "@shared/message-search";
import { builtOnFirstUse } from "../utils/builtOnFirstUse";
import { Highlight, rankPaletteItems } from "../utils/paletteMatch";
import { useMessageSearch, type MessageSearchCommand } from "../hooks/useMessageSearch";
import type { SettingsTarget } from "../lib/settingsTarget";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { captureModalFocus, trapModalFocus } from "../utils/modalFocus";
import { openHelpGuide } from "../utils/helpGuide";
import { openWhatsNew } from "../utils/whatsNew";
import type { PaletteWorkspaceCommand, PaletteWorkspaceIcon } from "../utils/paletteWorkspaceCommands";
import { profilePaletteCommands } from "../utils/profilePaletteCommands";
import { groupPaletteCommands } from "./sidebar/groupPaletteCommands";
import { SidebarGroupConversationsContext, useSidebarGroupActions } from "./sidebar/SidebarGroupActions";
import { SidebarProfilesContext } from "./sidebar/SidebarProfiles";
import { surfaceIcons } from "./workspacePanelIcons";
import { IconButton } from "./ui";
import { ProjectIcon } from "./ProjectIcon";
import { isProjectSettingsRow, SETTINGS_SECTION_ROWS } from "./settingsRows";
import { searchSettings } from "./settings/settingsMatcher";
import { useWatcherSurface, type WatcherSurfaceModel } from "./watcher/watcherContext";
import { watcherEntryFor } from "./watcher/watcherAvailability";
import { prefetchWatcherAttachDialog } from "./watcher/watcherLoaders";
import { createWatcherActions } from "../hooks/useWatcherActions";
import { reportWatcherDockError } from "../hooks/useWatcherDock";
import { watcherErrorText } from "../utils/watcherCopy";

export type CommandPaletteView = "search" | "new-chat";

type CommandPaletteProps = {
  open: boolean;
  initialView?: CommandPaletteView;
  currentProjectId: string | null;
  projects: Project[];
  conversations: Array<Conversation & Pick<ConversationShell, "delegatedFrom">>;
  newThreadShortcut: string;
  onClose: () => void;
  onSelectProject: (project: Project) => void;
  onSelectConversation: (conversation: Conversation) => void;
  sendCommand?: MessageSearchCommand;
  onSelectMessage?: (hit: MessageSearchHit, signal?: AbortSignal) => Promise<boolean>;
  onNewThread: () => void;
  onNewThreadIn: (project: Project) => void;
  onNewThreadWithoutProject?: () => void;
  onAddProject: () => void;
  onOpenSettings: (target?: SettingsTarget) => void;
  onOpenTasks?: () => void;
  onOpenLibrary?: () => void;
  onAddTask?: () => void;
  /** Surface, Git and window commands for the chat in the main window. */
  workspaceCommands?: readonly PaletteWorkspaceCommand[];
  groupChat?: Conversation | null;
  runs?: readonly WorkspaceRun[];
};

type PaletteItem = {
  id: string;
  group: typeof groupOrder[number];
  label: string;
  detail?: string;
  keywords?: string;
  icon: React.JSX.Element;
  shortcut?: string;
  match?: MessageSearchHit;
  run?: () => void;
  view?: CommandPaletteView;
  keepOpen?: boolean;
  /** Listed with its reason, but does nothing until it becomes available. */
  disabledReason?: string;
};

const groupOrder = ["Actions", "Surfaces", "Git", "Window", "Chat group", "Profiles", "Settings", "Projects", "Threads", "Messages"] as const;
const EMPTY_WORKSPACE_COMMANDS: readonly PaletteWorkspaceCommand[] = [];
const NO_RUNS: readonly WorkspaceRun[] = [];

const gitIcons = {
  commit: GitCommitHorizontal,
  fetch: RefreshCw,
  pull: CloudDownload,
  push: CloudUpload,
  "pull-request": GitPullRequest,
  branch: GitBranch,
};

const windowIcons = {
  "terminal-dock": PanelBottom,
  "new-window": PictureInPicture2,
};

function workspaceCommandIcon(icon: PaletteWorkspaceIcon): React.JSX.Element {
  if (icon.kind === "surface") return surfaceIcons[icon.surface];
  if (icon.kind === "profile") return <Layers size={14} aria-hidden="true" />;
  if (icon.kind === "group") return <Group size={14} aria-hidden="true" />;
  const Icon = icon.kind === "git" ? gitIcons[icon.action] : windowIcons[icon.action];
  return <Icon size={14} aria-hidden="true" />;
}
const ROWS_COVERED_BY_ACTIONS = new Set(["open-settings"]);

function watcherPaletteItems(surface: WatcherSurfaceModel | null, conversations: Conversation[]): PaletteItem[] {
  const watched = surface?.primaryConversationId
    ? conversations.find(({ id }) => id === surface.primaryConversationId)
    : undefined;
  if (!surface?.openAttachDialog || !watched) return [];
  const entry = watcherEntryFor(surface, watched);
  const base = { group: "Actions" as const, detail: watched.title, keywords: "watcher review", icon: <Eye size={14} /> };
  if (entry.kind === "attach") {
    return [{ ...base, id: "action:add-watcher", label: "Add a watcher", run: () => surface.openAttachDialog?.(watched.id, null) }];
  }
  if (entry.kind !== "show") return [];
  const { link } = entry;
  const request = surface.request;
  return [
    { ...base, id: "action:show-watcher", label: "Open watcher", run: () => surface.showWatcher(watched.id) },
    ...(link.status !== "paused" && request ? [{
      ...base,
      id: "action:pause-watcher",
      label: "Pause watcher",
      run: () => {
        void createWatcherActions(request, link.id).pause().catch((error: unknown) => {
          reportWatcherDockError(watched.id, watcherErrorText(error, "The watcher could not be paused."));
        });
      },
    }] : []),
    ...(link.status === "paused" && request ? [{
      ...base,
      id: "action:resume-watcher",
      label: link.pauseReason === "write-detected" ? "Resume watcher…" : "Resume watcher",
      run: () => {
        if (link.pauseReason === "write-detected") {
          surface.showWatcher(watched.id);
          return;
        }
        void createWatcherActions(request, link.id).resume().catch((error: unknown) => {
          reportWatcherDockError(watched.id, watcherErrorText(error, "The watcher could not resume."));
        });
      },
    }] : []),
  ];
}

function byGroup(left: PaletteItem, right: PaletteItem): number {
  return groupOrder.indexOf(left.group) - groupOrder.indexOf(right.group);
}

function filterItems(items: PaletteItem[], query: string, limit = true, wordMatches?: ReadonlySet<string>): PaletteItem[] {
  return rankPaletteItems(items, query, limit ? query.trim() ? 18 : 14 : undefined, wordMatches).sort(byGroup);
}

function searchItems(items: PaletteItem[], settings: () => PaletteItem[], query: string, contextual: () => PaletteItem[]): PaletteItem[] {
  // Chat commands join once the user types, so the opening list keeps its recent projects and chats.
  if (!query.trim()) return filterItems(items, query);
  const wordMatches = new Set(searchSettings(query, SETTINGS_SECTION_ROWS).flatMap(({ results }) => results.map(({ row }) => `settings:${row.id}`)));
  return [...filterItems([...items, ...contextual()], query), ...filterItems(settings(), query, true, wordMatches)].sort(byGroup);
}

export const CommandPalette = memo(function CommandPalette({ open, initialView = "search", currentProjectId, projects, conversations, newThreadShortcut, onClose, onSelectProject, onSelectConversation, sendCommand, onSelectMessage, onNewThread, onNewThreadIn, onNewThreadWithoutProject, onAddProject, onOpenSettings, onOpenTasks, onOpenLibrary, onAddTask, workspaceCommands = EMPTY_WORKSPACE_COMMANDS, groupChat = null, runs = NO_RUNS }: CommandPaletteProps): React.JSX.Element | null {
  const [view, setView] = useState(initialView);
  const choosingProject = view === "new-chat";
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openError, setOpenError] = useState(false);
  const opening = useRef<AbortController | null>(null);
  const restorePriorFocus = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);
  const search = useMessageSearch(open && !choosingProject, query, sendCommand);
  const watcherSurface = useWatcherSurface();
  useNativePreviewSuspension(open);

  useLayoutEffect(() => {
    if (!open) return;
    restorePriorFocus.current = true;
    const restoreFocus = captureModalFocus(false);
    searchRef.current?.focus({ preventScroll: true });
    return () => {
      opening.current?.abort();
      if (restorePriorFocus.current) restoreFocus();
    };
  }, [open]);

  const allItems = useMemo(() => {
    const actions: PaletteItem[] = [
      ...(projects.length > 0
        ? [{ id: "action:new-thread", group: "Actions" as const, label: "New chat", icon: <SquarePen size={14} />, shortcut: newThreadShortcut, run: onNewThread }]
        : []),
      ...(projects.length > 1
        ? [{ id: "action:new-thread-in", group: "Actions" as const, label: "New chat in…", icon: <SquarePen size={14} />, view: "new-chat" as const }]
        : []),
      ...(onNewThreadWithoutProject ? [{ id: "action:no-project", group: "Actions" as const, label: "Start without a project", icon: <SquarePen size={14} />, run: onNewThreadWithoutProject }] : []),
      { id: "action:add-project", group: "Actions", label: "Add project", icon: <FolderPlus size={14} />, run: onAddProject },
      ...(onOpenTasks ? [{ id: "action:tasks", group: "Actions" as const, label: "Open tasks", icon: <ListTodo size={14} />, run: onOpenTasks }] : []),
      ...(onOpenLibrary ? [{ id: "action:library", group: "Actions" as const, label: "Open Library", keywords: "saved answers bookmarks pages", icon: <Bookmark size={14} />, run: onOpenLibrary }] : []),
      ...(onAddTask ? [{ id: "action:add-task", group: "Actions" as const, label: "Add a task", keywords: "to-do todo", icon: <Plus size={14} />, run: onAddTask }] : []),
      { id: "action:settings", group: "Actions", label: "Open settings", icon: <Settings size={14} />, run: onOpenSettings },
      { id: "action:help", group: "Actions", label: "Open help", icon: <CircleHelp size={14} />, run: openHelpGuide },
      { id: "action:whats-new", group: "Actions", label: "What’s new", keywords: "release highlights changes update tour", icon: <Gift size={14} />, run: openWhatsNew },
      ...watcherPaletteItems(watcherSurface, conversations),
    ];
    const projectItems: PaletteItem[] = projects.filter((project) => project.workspaceKind !== "scratch").map((project) => ({ id: `project:${project.id}`, group: "Projects", label: project.name, detail: project.path, icon: <ProjectIcon project={project} size={14} />, run: () => onSelectProject(project) }));
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    const threadItems: PaletteItem[] = conversations.filter((thread) => thread.archivedAt === null && isListedConversation(thread)).map((thread) => ({ id: `thread:${thread.id}`, group: "Threads", label: thread.title, detail: projectNames.get(thread.projectId) ?? "Thread", icon: <MessageSquare size={14} />, run: () => onSelectConversation(thread) }));
    return [...actions, ...projectItems, ...threadItems];
  }, [conversations, newThreadShortcut, onAddProject, onNewThread, onNewThreadWithoutProject, onOpenSettings, onOpenTasks, onOpenLibrary, onAddTask, onSelectConversation, onSelectProject, projects, watcherSurface]);
  const profiles = useContext(SidebarProfilesContext);
  const groupActions = useSidebarGroupActions();
  const groupConversations = useContext(SidebarGroupConversationsContext);
  const contextItems = useMemo(() => builtOnFirstUse((): PaletteItem[] => [
    ...workspaceCommands,
    ...(groupActions && groupChat ? groupPaletteCommands(groupActions, groupConversations, runs, groupChat, Date.now()) : []),
    ...(profiles ? profilePaletteCommands(profiles.platform, profiles.workScope) : []),
  ].map((command) => ({
    id: `chat-${command.id}`,
    group: command.group,
    label: command.label,
    detail: command.disabledReason ?? command.detail,
    keywords: command.keywords,
    icon: workspaceCommandIcon(command.icon),
    shortcut: command.shortcut,
    disabledReason: command.disabledReason,
    run: command.run,
  }))), [groupActions, groupChat, groupConversations, profiles, runs, workspaceCommands]);
  const settingsItems = useMemo(() => builtOnFirstUse((): PaletteItem[] => {
    const regular = projects.filter((project) => project.workspaceKind !== "scratch");
    const projectId = (regular.find(({ id }) => id === currentProjectId) ?? regular[0])?.id;
    return SETTINGS_SECTION_ROWS.flatMap(({ label, rows }) => rows.flatMap((row) => {
      if (ROWS_COVERED_BY_ACTIONS.has(row.id)) return [];
      const project = isProjectSettingsRow(row);
      if (project && !projectId) return [];
      const target: SettingsTarget = { section: row.sectionId, anchor: row.id, ...(project ? { projectId } : {}) };
      return [{ id: `settings:${row.id}`, group: "Settings" as const, label: row.title, detail: label,
        keywords: row.keywords.join(" "), icon: <Settings size={14} />, run: () => onOpenSettings(target) }];
    }));
  }), [currentProjectId, onOpenSettings, projects]);
  const { loadMore: searchOlderMessages, loadingMore: searchingOlderMessages } = search;
  const messageItems = useMemo<PaletteItem[]>(() => {
    if (!onSelectMessage) return [];
    const hits: PaletteItem[] = (search.result?.hits ?? []).flatMap((hit) => {
      const conversation = conversations.find((candidate) => candidate.id === hit.conversationId && candidate.projectId === hit.projectId
        && candidate.archivedAt === null && isListedConversation(candidate));
      const project = projects.find(({ id }) => id === hit.projectId);
      if (!conversation || !project) return [];
      return [{ id: `message:${hit.messageId}`, group: "Messages" as const, label: conversation.title,
        detail: `${project.name} · ${hit.role === "user" ? "Your message" : "Agent answer"}`,
        icon: <MessageSquare size={14} />, match: hit }];
    });
    if (!search.result?.continuation) return hits;
    return [...hits, {
      id: "message-search:older", group: "Messages", label: "Search older messages",
      detail: search.result.hasMore ? "More messages match this search" : "Older history has not been searched yet",
      icon: <Search size={14} aria-hidden="true" />, keepOpen: true, run: searchOlderMessages,
      ...(searchingOlderMessages ? { disabledReason: "Searching older messages…" } : {}),
    }];
  }, [search.result, conversations, projects, onSelectMessage, searchOlderMessages, searchingOlderMessages]);
  const projectChoices = useMemo<PaletteItem[]>(() => {
    const current = projects.find(({ id }) => id === currentProjectId);
    const choices: PaletteItem[] = (current ? [current, ...projects.filter((project) => project !== current)] : projects).filter((project) => project.workspaceKind !== "scratch").map((project) => ({
      id: `new-thread-in:${project.id}`, group: "Projects" as const, label: project.name, detail: project.path,
      icon: <ProjectIcon project={project} size={14} />, shortcut: project === current ? "Current" : undefined,
      run: () => onNewThreadIn(project),
    }));
    if (onNewThreadWithoutProject) choices.splice(current && current.workspaceKind !== "scratch" ? 1 : 0, 0, {
      id: "new-thread-in:none", group: "Projects", label: "No project", detail: "Start in a separate local folder",
      icon: <MessageSquare size={14} />, run: onNewThreadWithoutProject,
    });
    return choices;
  }, [currentProjectId, onNewThreadIn, onNewThreadWithoutProject, projects]);
  const filterView = (value: string): PaletteItem[] => choosingProject ? filterItems(projectChoices, value, false) : searchItems(allItems, settingsItems, value, contextItems);
  const items = useMemo(() => choosingProject ? filterItems(projectChoices, query, false) : [...searchItems(allItems, settingsItems, query, contextItems), ...messageItems], [allItems, choosingProject, contextItems, messageItems, projectChoices, query, settingsItems]);
  const activeIndex = Math.max(0, items.findIndex(({ id }) => id === activeId));
  const activeItemId = items[activeIndex]?.id;
  const visibleItemId = useRef(activeItemId);
  useEffect(() => {
    if (activeItemId === "action:add-watcher") prefetchWatcherAttachDialog();
    if (!activeItemId || visibleItemId.current === activeItemId) return;
    visibleItemId.current = activeItemId;
    document.getElementById(`palette-${activeItemId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeItemId]);

  if (!open) return null;

  const closePalette = () => {
    opening.current?.abort();
    setOpenError(false);
    setQuery("");
    setActiveId(null);
    onClose();
  };
  const changeView = (next: CommandPaletteView) => {
    opening.current?.abort();
    setOpenError(false);
    setQuery("");
    setActiveId(null);
    setView(next);
    searchRef.current?.focus();
  };
  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.disabledReason) { searchRef.current?.focus(); return; }
    if (item.view) { changeView(item.view); return; }
    if (item.keepOpen) { item.run?.(); searchRef.current?.focus(); return; }
    if (item.match && onSelectMessage) {
      opening.current?.abort();
      const controller = new AbortController();
      opening.current = controller;
      setOpenError(false);
      void onSelectMessage(item.match, controller.signal).catch(() => false).then((selected) => {
        if (controller.signal.aborted || opening.current !== controller) return;
        if (selected) {
          // The accepted result owns focus, including a row still mounting.
          // Restoring the old control would cancel that pending handoff.
          restorePriorFocus.current = false;
          closePalette();
        }
        else {
          setOpenError(true);
          searchRef.current?.focus();
        }
      });
      return;
    }
    closePalette();
    item.run?.();
  };
  const groups = groupOrder.map((group) => ({ group, items: items.map((item, index) => ({ item, index })).filter(({ item }) => item.group === group) })).filter(({ items: groupItems }) => groupItems.length > 0);

  return (
    <div className="palette-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closePalette(); }}>
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={choosingProject ? "New chat in project" : "Search Inertia"}
        onKeyDown={(event) => {
          trapModalFocus(event, event.currentTarget);
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (choosingProject && initialView === "search") changeView("search");
          else closePalette();
        }}
      >
        <div className="palette-search">
          {choosingProject ? <SquarePen size={16} aria-hidden="true" /> : <Search size={16} />}
          <input
            ref={searchRef}
            value={query}
            maxLength={MESSAGE_SEARCH_QUERY_MAX}
            onChange={(event) => { opening.current?.abort(); setOpenError(false); setQuery(event.target.value); setActiveId(null); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Backspace" && choosingProject && initialView === "search" && !event.currentTarget.value) { event.preventDefault(); changeView("search"); }
              if (event.key === "ArrowDown") { event.preventDefault(); setActiveId(items[(activeIndex + 1) % items.length]?.id ?? null); }
              if (event.key === "ArrowUp") { event.preventDefault(); setActiveId(items[(activeIndex - 1 + items.length) % items.length]?.id ?? null); }
              if (event.key === "Enter") {
                event.preventDefault();
                const currentQuery = event.currentTarget.value;
                const currentItems = currentQuery === query ? items : filterView(currentQuery);
                run(currentItems[currentQuery === query ? activeIndex : 0]);
              }
            }}
            placeholder={choosingProject ? "Start a new chat in…" : "Search commands, projects, chats, and messages…"}
            aria-label={choosingProject ? "Search projects for the new chat" : "Search commands, projects, chats, and messages"}
            aria-controls="palette-results"
            aria-activedescendant={items[activeIndex] ? `palette-${items[activeIndex].id}` : undefined}
            role="combobox"
            aria-expanded="true"
            autoComplete="off"
          />
          <IconButton label="Close search" onClick={closePalette}><X size={16} /></IconButton>
        </div>
        <div className="palette-results">
          <div id="palette-results" role="listbox" aria-label={choosingProject ? "Projects" : "Search results"}>
          {groups.map(({ group, items: groupItems }) => (
            <div className="palette-group" role="group" aria-label={group} key={group}>
              <span>{group}</span>
              {groupItems.map(({ item, index }) => (
                <button type="button" tabIndex={-1} id={`palette-${item.id}`} role="option" aria-selected={activeIndex === index} aria-disabled={item.disabledReason ? true : undefined} className={activeIndex === index ? "is-active" : undefined} key={item.id} onPointerMove={() => setActiveId(item.id)} onClick={() => run(item)}>
                  {item.icon}<span><strong><Highlight text={item.label} query={query} /></strong>{item.detail && <small>{item.detail}</small>}{item.match && <span className="palette-message-snippet"><Highlight text={item.match.snippet} query={query} /></span>}</span>{item.shortcut && <kbd>{item.shortcut}</kbd>}{item.view && <ChevronRight size={14} aria-hidden="true" className="palette-item-chevron" />}
                </button>
              ))}
            </div>
          ))}
          </div>
          {openError && <div className="palette-search-status" role="alert">Could not open this message. Try again.</div>}
          {search.loading && <div className="palette-search-status" role="status">Searching messages…</div>}
          {search.error && <div className="palette-search-status" role="status">{search.error} <button type="button" onClick={() => { search.retry(); searchRef.current?.focus(); }}>Retry</button></div>}
          {search.loadingMore && <div className="palette-search-status" role="status">Searching older messages…</div>}
          {search.moreError && <div className="palette-search-status" role="status">{search.moreError}</div>}
          {search.result?.indexing && <div className="palette-search-status" role="status">Indexing older messages… Searching them takes longer until indexing finishes.</div>}
          {search.result?.incomplete && !search.result.continuation && <div className="palette-search-status" role="status">Some very large messages could not be searched.</div>}
          {items.length === 0 && (choosingProject
            ? <p className="palette-empty">No matching projects</p>
            : !search.loading && !search.error && !search.result?.incomplete && <p className="palette-empty">No matches</p>)}
        </div>
        <footer className="palette-footer" aria-hidden="true">
          <span><kbd className="kbd-chip">↑↓</kbd>Navigate</span>
          <span><kbd className="kbd-chip">↵</kbd>Select</span>
          <span><kbd className="kbd-chip">Esc</kbd>{choosingProject && initialView === "search" ? "Back" : "Close"}</span>
        </footer>
      </section>
    </div>
  );
});
