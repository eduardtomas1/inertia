import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ChevronRight, MessageSquare, Trash2 } from "lucide-react";

import type { Project } from "@shared/contracts";
import { PROJECT_COLOR_NAMES, PROJECT_COLOR_PALETTE } from "@shared/project-colors";
import {
  MAX_PROJECT_PROFILE_NAME_CHARS,
  type ProjectProfile,
} from "@shared/project-profiles";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { trapModalFocus } from "../../utils/modalFocus";
import { IconButton } from "../ui";
import { profileTintStyle, type ProfileActions } from "./profilePresentation";
import { ProjectMark } from "./ProjectMark";

export const PROFILE_EDITOR_WIDTH = 256;

function pinnedFirst(projects: readonly Project[]): Project[] {
  return [...projects.filter((project) => project.preferences?.pinned), ...projects.filter((project) => !project.preferences?.pinned)];
}

export function ProfileEditor({ profile, profiles, projects, trigger, actions, onClose }: {
  profile: ProjectProfile;
  profiles: readonly ProjectProfile[];
  projects: readonly Project[];
  trigger: HTMLButtonElement | null;
  actions: ProfileActions;
  onClose: () => void;
}): React.JSX.Element {
  const [name, setName] = useState(profile.name);
  const surface = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(true);
  const id = useId();
  const members = new Set(profile.projectIds);
  const regular = pinnedFirst(projects.filter(({ workspaceKind }) => workspaceKind !== "scratch"));
  const scratch = projects.find(({ workspaceKind }) => workspaceKind === "scratch");
  const index = profiles.findIndex(({ id: candidate }) => candidate === profile.id);
  useNativePreviewSuspension(true);

  useLayoutEffect(() => {
    const popup = surface.current;
    const position = (): void => {
      if (!popup || !trigger) return;
      const bounds = trigger.getBoundingClientRect();
      const width = Math.min(PROFILE_EDITOR_WIDTH, window.innerWidth - 16);
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8))}px`;
      popup.style.bottom = `${window.innerHeight - bounds.top + 6}px`;
      popup.style.setProperty("--profile-editor-height", `${Math.max(160, bounds.top - 18)}px`);
    };
    position();
    popup?.showPopover?.();
    nameInput.current?.focus({ preventScroll: true });
    nameInput.current?.select();
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      if (restoreFocus.current && trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);

  const commitName = (): void => {
    const next = name.trim();
    if (!next) { setName(profile.name); return; }
    setName(next);
    if (next !== profile.name) actions.update(profile.id, { name: next });
  };
  const toggleProject = (projectId: string): void => {
    actions.update(profile.id, {
      projectIds: members.has(projectId)
        ? profile.projectIds.filter((candidate) => candidate !== projectId)
        : [...profile.projectIds, projectId],
    });
  };
  const move = (offset: 1 | -1): void => {
    const order = profiles.map(({ id: candidate }) => candidate);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target]!, order[index]!];
    actions.reorder(order);
  };
  const projectRow = (project: Project, label: string, mark: React.JSX.Element): React.JSX.Element => (
    <button
      type="button"
      role="checkbox"
      aria-checked={members.has(project.id)}
      className="profile-editor-project"
      key={project.id}
      onClick={() => toggleProject(project.id)}
    >
      {mark}
      <span>{label}</span>
      {members.has(project.id) && <Check size={14} aria-hidden="true" />}
    </button>
  );

  return createPortal(
    <div
      ref={surface}
      className="profile-editor-popover"
      popover="auto"
      role="presentation"
      onToggle={(event) => {
        if (event.newState !== "closed") return;
        restoreFocus.current = false;
        onClose();
      }}
    >
      <section
        className="profile-editor"
        role="dialog"
        aria-label={`Edit profile ${profile.name}`}
        onKeyDown={(event) => {
          trapModalFocus(event, event.currentTarget);
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        <label className="profile-editor-field" htmlFor={`${id}-name`}>
          <span>Name</span>
          <input
            ref={nameInput}
            id={`${id}-name`}
            value={name}
            maxLength={MAX_PROJECT_PROFILE_NAME_CHARS}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              commitName();
            }}
          />
        </label>
        <div className="profile-editor-swatches project-swatches" role="radiogroup" aria-label="Colour">
          {PROJECT_COLOR_NAMES.map((color) => (
            <button
              type="button"
              role="radio"
              aria-checked={profile.color === color}
              aria-label={PROJECT_COLOR_PALETTE[color].label}
              className="project-swatch"
              style={profileTintStyle(color)}
              key={color}
              onClick={() => { if (profile.color !== color) actions.update(profile.id, { color }); }}
            >
              <span className="project-swatch-fill"><Check size={12} aria-hidden="true" /></span>
            </button>
          ))}
        </div>
        <div className="profile-editor-projects" role="group" aria-label="Projects in this profile">
          <span className="profile-editor-heading" aria-hidden="true">Projects</span>
          {regular.map((project) => projectRow(project, project.name, <ProjectMark project={project} size={16} />))}
          {scratch && projectRow(scratch, "Chats without a project", <MessageSquare size={14} aria-hidden="true" />)}
          {regular.length === 0 && !scratch && <p className="profile-editor-empty">No projects yet</p>}
        </div>
        <div className="profile-editor-actions">
          <IconButton label="Move left" disabled={index <= 0} onClick={() => move(-1)}><ChevronLeft size={14} /></IconButton>
          <IconButton label="Move right" disabled={index < 0 || index >= profiles.length - 1} onClick={() => move(1)}><ChevronRight size={14} /></IconButton>
          <button
            type="button"
            className="subtle-button profile-editor-delete"
            onClick={() => {
              actions.remove(profile.id);
              onClose();
            }}
          >
            <Trash2 size={14} aria-hidden="true" />Delete
          </button>
          <button type="button" className="secondary-button profile-editor-done" onClick={onClose}>Done</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
