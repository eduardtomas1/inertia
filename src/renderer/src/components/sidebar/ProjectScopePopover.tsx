import type { Project } from "@shared/contracts";
import type { ProjectAppearanceUpdate } from "../ProjectCustomizePanel";
import { ProjectSearchDialog } from "../ProjectSearchDialog";
import { ProjectMark } from "./ProjectMark";
import "./project-scope-popover.css";

export const PROJECT_SCOPE_POPOVER_WIDTH = 288;

function projectMark(project: Project): React.JSX.Element {
  return <ProjectMark project={project} size={16} />;
}

export function ProjectScopePopover({ projects, selectedId, trigger, onClose, onSelect, onAdd, onManage, onCustomize, onOpenSettings }: {
  projects: readonly Project[];
  selectedId: string | null;
  trigger: HTMLButtonElement | null;
  onClose: () => void;
  onSelect: (id: string | null) => void;
  onAdd?: () => void;
  onManage?: (project: Project) => void;
  onCustomize?: ProjectAppearanceUpdate;
  onOpenSettings?: (project: Project) => void;
}): React.JSX.Element {
  return (
    <ProjectSearchDialog
      projects={projects}
      selectedId={selectedId}
      includeAll
      label="Choose project filter"
      trigger={trigger}
      width={PROJECT_SCOPE_POPOVER_WIDTH}
      className="project-scope-popover"
      mark={projectMark}
      onClose={onClose}
      onSelect={onSelect}
      onAdd={onAdd}
      onManage={onManage}
      onCustomize={onCustomize}
      onOpenSettings={onOpenSettings}
    />
  );
}
