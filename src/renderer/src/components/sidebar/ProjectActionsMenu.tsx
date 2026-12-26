import { useLayoutEffect, useRef } from "react";
import { Check, FolderOpen, Pencil, Settings, SquarePen, Trash2 } from "lucide-react";
import type { Project, ProjectGroupingMode } from "@shared/contracts";
import { projectRepositoryLimitChoices } from "../../../../shared/project-repository-limit";
import { navigateMenuItems } from "../../utils/menuKeyboard";
import { HintButton } from "../HintButton";

function groupingLabel(mode: ProjectGroupingMode): string {
  if (mode === "repository") return "Repository";
  if (mode === "repository-path") return "Repository + folder";
  return "Keep separate";
}

export function ProjectActionsMenu({
  project,
  globalGrouping,
  running,
  detached,
  setPopover,
  onDismiss,
  onCreateConversation,
  onOpenProject,
  onOpenProjectSettings,
  onStartRename,
  onSetProjectGrouping,
  onSetProjectGitRepositoryLimit,
  onRemoveProject,
}: {
  project: Project;
  globalGrouping: ProjectGroupingMode;
  running: boolean;
  detached: boolean;
  setPopover: (node: HTMLDivElement | null) => void;
  onDismiss: (reason: "selection" | "context-change") => void;
  onCreateConversation: (project: Project) => void;
  onOpenProject: (project: Project) => void;
  onOpenProjectSettings?: (project: Project) => void;
  onStartRename: (project: Project) => void;
  onSetProjectGrouping: (project: Project, groupingMode: ProjectGroupingMode | null) => void;
  onSetProjectGitRepositoryLimit: (project: Project, limit: number) => void;
  onRemoveProject: (project: Project) => void;
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    menuRef.current
      ?.querySelector<HTMLButtonElement>('[role^="menuitem"]:not([disabled])')
      ?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={(node) => {
        menuRef.current = node;
        setPopover(node);
      }}
      id={`project-actions-${project.id}`}
      data-project-menu-id={project.id}
      className="project-menu"
      role="menu"
      aria-label={`Project actions for ${project.name}`}
      onKeyDown={navigateMenuItems}
    >
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => { onDismiss("selection"); onCreateConversation(project); }}>
        <SquarePen size={14} />New chat in {project.name}
      </button>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => { onDismiss("selection"); onOpenProject(project); }}>
        <FolderOpen size={14} />Open folder
      </button>
      {onOpenProjectSettings && (
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => { onDismiss("context-change"); onOpenProjectSettings(project); }}>
          <Settings size={14} />Project settings
        </button>
      )}
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => onStartRename(project)}>
        <Pencil size={14} />Rename
      </button>
      <div role="separator" />
      <div role="group" aria-label="Grouping behavior">
        <button
          type="button"
          role="menuitemradio"
          tabIndex={-1}
          aria-checked={project.groupingMode === null}
          onClick={() => { onDismiss("selection"); onSetProjectGrouping(project, null); }}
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
            onClick={() => { onDismiss("selection"); onSetProjectGrouping(project, mode); }}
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
              onDismiss("selection");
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
          onDismiss("selection");
          onRemoveProject(project);
        }}
      >
        <Trash2 size={14} />Remove project
      </HintButton>
    </div>
  );
}
