import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Project } from "@shared/contracts";
import { ProjectSearchDialog } from "./ProjectSearchDialog";
import type { NewChatProjectPicker } from "./composer/types";
import "./EmptyThreadHero.css";

export function EmptyThreadHero({ project, picker }: {
  project: Pick<Project, "name" | "workspaceKind">;
  picker?: NewChatProjectPicker;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const subline = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const disabled = picker?.disabled ?? true;
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const scratch = project.workspaceKind === "scratch";
  const name = project.name.trim() || "this project";
  const openFrom = (button: HTMLButtonElement | null): void => {
    if (disabled) return;
    setAnchor(button);
    setOpen((current) => !current);
  };
  const dialog = open && picker && !disabled && (
    <ProjectSearchDialog projects={picker.projects} selectedId={picker.selectedProject.id}
      onSelectNoProject={() => { if (picker.selectedProject.workspaceKind !== "scratch") picker.onChange(null); }}
      label="Choose project" trigger={anchor} onClose={() => setOpen(false)} onSelect={(id) => {
        const next = picker.projects.find((candidate) => candidate.id === id);
        if (next && next.id !== picker.selectedProject.id) picker.onChange(next);
      }} />
  );
  if (scratch) {
    return (
      <div className="empty-thread">
        <h3>What should we work on?</h3>
        {picker && (
          <button ref={subline} type="button" className="empty-thread-subline" disabled={disabled}
            aria-haspopup="dialog" aria-expanded={open && !disabled}
            onClick={() => openFrom(subline.current)}>
            or choose a project
          </button>
        )}
        {dialog}
      </div>
    );
  }
  const title = `What should we build in ${name}?`;
  return (
    <div className="empty-thread">
      <h3 aria-label={title}>
        What should we build in{" "}
        {picker ? (
          <button ref={trigger} type="button" className="empty-thread-project is-picker"
            aria-label={`Switch project, ${name}`} aria-haspopup="dialog" aria-expanded={open && !disabled}
            disabled={disabled}
            onClick={() => openFrom(trigger.current)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (!open) openFrom(trigger.current);
              }
            }}>
            <span>{name}</span><ChevronDown aria-hidden="true" size={16} />
          </button>
        ) : <span className="empty-thread-project">{name}</span>}?
      </h3>
      {picker && (
        <button type="button" className="empty-thread-subline" disabled={disabled}
          onClick={() => picker.onChange(null)}>
          or start without a project
        </button>
      )}
      {dialog}
    </div>
  );
}
