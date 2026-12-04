import { Folder, FolderPlus } from "lucide-react";
import clsx from "clsx";
import { useRef, useState } from "react";
import type { Project } from "@shared/contracts";
import type { ProjectAppearanceUpdate } from "../ProjectCustomizePanel";
import { TooltipButton } from "../TooltipButton";
import { IconButton } from "../ui";
import { ProjectMark } from "./ProjectMark";
import { ProjectScopePopover } from "./ProjectScopePopover";

export function ProjectScopePicker({ projects, selectedId, onSelect, onAdd, disabled, onManage, onCustomize, onOpenSettings }: {
  projects: readonly Project[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  disabled: boolean;
  onManage?: (project: Project, trigger: HTMLButtonElement) => void;
  onCustomize?: ProjectAppearanceUpdate;
  onOpenSettings?: (project: Project) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = projects.find((project) => project.id === selectedId);
  return (
    <div className="sidebar-project-scope">
      <TooltipButton ref={trigger} type="button" className={clsx("project-scope-trigger", selected && "is-filtered")}
        tooltip={selected ? `Showing ${selected.name}` : "Filter by project"} describeTooltip={false}
        aria-label="Filter work by project" aria-haspopup="dialog" aria-expanded={open}
        aria-description={selected ? `Showing ${selected.name}` : "Showing all projects"}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); }
        }}>
        {selected ? <ProjectMark project={selected} size={16} /> : <Folder size={16} aria-hidden="true" />}
      </TooltipButton>
      <IconButton label="Add project" disabled={disabled} onClick={onAdd}><FolderPlus size={16} /></IconButton>
      {open && <ProjectScopePopover projects={projects} selectedId={selected?.id ?? null}
        trigger={trigger.current} onClose={() => setOpen(false)} onSelect={onSelect}
        onAdd={disabled ? undefined : onAdd} onCustomize={onCustomize} onOpenSettings={onOpenSettings}
        onManage={onManage ? (project) => { if (trigger.current) onManage(project, trigger.current); } : undefined} />}
    </div>
  );
}
