import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Columns2, Search, SquarePen, X } from "lucide-react";
import type { Project } from "@shared/contracts";
import { loadMultiSpawnDialog } from "../lazySurfaceLoaders";
import type { ProjectAppearanceUpdate } from "../ProjectCustomizePanel";
import { IconButton } from "../ui";
import { ProjectScopePicker } from "./ProjectScopePicker";

export function SidebarSearchField({ query, onQueryChange, onClose }: {
  query: string;
  onQueryChange: (query: string) => void;
  onClose: (refocus: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="sidebar-search-wrap">
      <Search size={16} aria-hidden="true" />
      <input
        value={query}
        autoFocus
        data-sidebar-focus-fallback
        aria-label="Search projects and conversations"
        placeholder="Search"
        type="search"
        onChange={(event) => onQueryChange(event.target.value)}
        onBlur={(event) => {
          if (query || !document.hasFocus() || document.activeElement === event.currentTarget) return;
          onClose(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose(true);
        }}
      />
      <IconButton label="Close search" className="search-clear" onClick={() => onClose(true)}><X size={14} /></IconButton>
    </div>
  );
}

function ProjectRenameForm({ project, onRename, onEnd }: {
  project: Project;
  onRename: (project: Project, name: string) => void;
  onEnd: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(project.name);
  return (
    <form
      className="sidebar-project-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim()) onRename(project, draft.trim());
        onEnd();
      }}
    >
      <label htmlFor="sidebar-project-rename" className="visually-hidden">Rename project</label>
      <span>
        <input
          id="sidebar-project-rename"
          value={draft}
          autoFocus
          maxLength={80}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onEnd();
          }}
        />
        <button type="submit">Save</button>
      </span>
    </form>
  );
}

export function SidebarHeader({
  online,
  busy,
  projects,
  newChatProjectId,
  scopeProjectId,
  query,
  newChatShortcut,
  projectMenu,
  renamingProject,
  preview,
  onQueryChange,
  onOpenHome,
  onClose,
  onCreateConversation,
  onChooseNewChatProject,
  onOpenMultiSpawn,
  onImportProject,
  onSelectProject,
  onManageProject,
  onRenameProject,
  onEndProjectRename,
  onUpdateProjectAppearance,
  onOpenProjectSettings,
}: {
  online: boolean;
  busy: boolean;
  projects: readonly Project[];
  newChatProjectId: string | null;
  scopeProjectId: string | null;
  query: string;
  newChatShortcut?: string;
  projectMenu: ReactNode;
  renamingProject: Project | undefined;
  preview: ReactNode;
  onQueryChange: (query: string) => void;
  onOpenHome: () => void;
  onClose: () => void;
  onCreateConversation: (project: Project) => void;
  onChooseNewChatProject: () => void;
  onOpenMultiSpawn: () => void;
  onImportProject: () => void;
  onSelectProject: (projectId: string | null) => void;
  onManageProject: (project: Project, trigger: HTMLButtonElement) => void;
  onRenameProject: (project: Project, name: string) => void;
  onEndProjectRename: () => void;
  onUpdateProjectAppearance?: ProjectAppearanceUpdate;
  onOpenProjectSettings?: (project: Project) => void;
}): React.JSX.Element {
  const newChatShortcutId = useId();
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || query !== "";
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const refocusToggleRef = useRef(false);
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (searching || !refocusToggleRef.current) return;
    refocusToggleRef.current = false;
    searchToggleRef.current?.focus({ preventScroll: true });
  }, [searching]);
  const closeSearch = (refocus: boolean): void => {
    refocusToggleRef.current = refocus;
    onQueryChange("");
    setSearchOpen(false);
  };
  return (
    <>
      <div className="sidebar-brand drag-region">
        {preview}
        <button type="button" className="brand-lockup no-drag" aria-label="Start a new chat" onClick={onOpenHome}>
          <span className="brand-logo" aria-hidden="true" />
          <span className="brand-name">Inertia</span>
        </button>
        <IconButton label="Close navigation" className="mobile-close no-drag" onClick={onClose}><X size={16} /></IconButton>
      </div>
      <div ref={rowRef} className="sidebar-project-navigation sidebar-primary-row">
        {searching ? (
          <SidebarSearchField query={query} onQueryChange={onQueryChange} onClose={closeSearch} />
        ) : (
          <>
            <button
              type="button"
              className="sidebar-primary-action"
              aria-describedby={newChatShortcut ? newChatShortcutId : undefined}
              aria-haspopup={projects.length !== 1 ? "dialog" : undefined}
              disabled={!online}
              onClick={(event) => {
                if (projects.length > 1 && !event.shiftKey) {
                  onChooseNewChatProject();
                  return;
                }
                const target = projects.find((project) => project.id === newChatProjectId) ?? projects[0];
                if (target) onCreateConversation(target);
                else onChooseNewChatProject();
              }}
            >
              <SquarePen size={16} aria-hidden="true" />
              <span>New chat</span>
              {newChatShortcut && <kbd id={newChatShortcutId} aria-hidden="true">{newChatShortcut}</kbd>}
            </button>
            <IconButton
              ref={searchToggleRef}
              label="Search"
              className="sidebar-search-toggle"
              data-sidebar-focus-fallback
              onClick={() => setSearchOpen(true)}
            >
              <Search size={16} />
            </IconButton>
            <IconButton
              label="New duo"
              className="multi-spawn-button"
              disabled={!online || !projects.length}
              onFocus={() => void loadMultiSpawnDialog()}
              onPointerDown={() => void loadMultiSpawnDialog()}
              onPointerEnter={() => void loadMultiSpawnDialog()}
              onClick={onOpenMultiSpawn}
            >
              <Columns2 size={16} />
            </IconButton>
            <ProjectScopePicker
              projects={projects}
              selectedId={scopeProjectId}
              onSelect={onSelectProject}
              onAdd={onImportProject}
              disabled={busy || !online}
              onCustomize={online ? onUpdateProjectAppearance : undefined}
              onOpenSettings={onOpenProjectSettings}
              onManage={onManageProject}
            />
          </>
        )}
        {projectMenu && <div className="sidebar-scope-actions">{projectMenu}</div>}
      </div>
      {renamingProject && (
        <ProjectRenameForm
          key={renamingProject.id}
          project={renamingProject}
          onRename={onRenameProject}
          onEnd={() => {
            onEndProjectRename();
            rowRef.current?.querySelector<HTMLElement>(".project-scope-trigger")?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
