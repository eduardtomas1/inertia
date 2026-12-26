import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { ColorSwatchGroup } from "../ColorSwatchGroup";
import { IconButton } from "../ui";
import { profileTintStyle, type ProfileActions } from "./profilePresentation";
import { ProjectMark } from "./ProjectMark";
import { useProfileMembership } from "./useProfileMembership";

export const PROFILE_EDITOR_WIDTH = 256;

const COLOR_SWATCHES = PROJECT_COLOR_NAMES.map((color) => ({
  id: color,
  label: PROJECT_COLOR_PALETTE[color].label,
  style: profileTintStyle(color),
}));

function pinnedFirst(projects: readonly Project[]): Project[] {
  return [...projects.filter((project) => project.preferences?.pinned), ...projects.filter((project) => !project.preferences?.pinned)];
}

export function ProfileEditor({ profile, profiles, projects, trigger, actions, confirmDelete, onClose, onDelete }: {
  profile: ProjectProfile;
  profiles: readonly ProjectProfile[];
  projects: readonly Project[];
  trigger: HTMLButtonElement | null;
  actions: ProfileActions;
  confirmDelete: boolean;
  onClose: () => void;
  onDelete: () => void;
}): React.JSX.Element {
  const [name, setName] = useState(profile.name);
  const [confirming, setConfirming] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(true);
  const keepName = useRef(true);
  const typedName = useRef(name);
  typedName.current = name;
  const savedName = useRef(profile.name);
  savedName.current = profile.name;
  const requestedName = useRef<string | null>(null);
  const membership = useProfileMembership(profile, actions.setProject);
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

  useEffect(() => {
    if (requestedName.current === profile.name) requestedName.current = null;
  }, [profile]);

  const saveName = useCallback((typed: string): string => {
    const next = typed.trim();
    const known = requestedName.current ?? savedName.current;
    if (!next || next === known) return known;
    requestedName.current = next;
    actions.update(profile.id, { name: next }).catch(() => {
      if (requestedName.current === next) requestedName.current = null;
    });
    return next;
  }, [actions, profile.id]);

  useEffect(() => () => {
    if (keepName.current) saveName(typedName.current);
  }, [saveName]);

  const wasConfirming = useRef(false);
  useLayoutEffect(() => {
    if (confirming) cancelDelete.current?.focus({ preventScroll: true });
    else if (wasConfirming.current) deleteButton.current?.focus({ preventScroll: true });
    wasConfirming.current = confirming;
  }, [confirming]);

  const remove = (): void => {
    keepName.current = false;
    restoreFocus.current = false;
    onDelete();
  };
  const move = (offset: 1 | -1): void => {
    const target = index + offset;
    if (index >= 0 && target >= 0 && target < profiles.length) actions.move(profile.id, offset);
  };
  const projectRow = (project: Project, label: string, mark: React.JSX.Element): React.JSX.Element => {
    const included = membership.includes(project.id);
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={included}
        className="profile-editor-project"
        key={project.id}
        onClick={() => membership.toggle(project.id)}
      >
        {mark}
        <span>{label}</span>
        {included && <Check size={14} aria-hidden="true" />}
      </button>
    );
  };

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
        aria-modal="true"
        aria-label={`Edit profile ${profile.name}`}
        onKeyDown={(event) => {
          trapModalFocus(event, event.currentTarget);
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          keepName.current = false;
          onClose();
        }}
      >
        <input
          ref={nameInput}
          className="profile-editor-name"
          aria-label="Profile name"
          value={name}
          maxLength={MAX_PROJECT_PROFILE_NAME_CHARS}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => {
            if (keepName.current) setName(saveName(name));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            setName(saveName(name));
          }}
        />
        <ColorSwatchGroup
          label="Profile colour"
          className="profile-editor-swatches"
          swatches={COLOR_SWATCHES}
          value={profile.color}
          onChange={(color) => void actions.update(profile.id, { color }).catch(() => undefined)}
        />
        <div className="profile-editor-projects" role="group" aria-label="Projects in this profile">
          {regular.map((project) => projectRow(project, project.name, <ProjectMark project={project} size={16} />))}
          {scratch && projectRow(scratch, "Chats without a project", <MessageSquare size={14} aria-hidden="true" />)}
          {regular.length === 0 && !scratch && <p className="profile-editor-empty">No projects yet</p>}
        </div>
        {confirming ? (
          <div
            className="profile-editor-actions"
            role="group"
            aria-label={`Confirm deleting ${profile.name}`}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setConfirming(false);
            }}
          >
            <span className="profile-editor-confirm">Delete this profile?</span>
            <button ref={cancelDelete} type="button" className="subtle-button" onClick={() => setConfirming(false)}>Cancel</button>
            <button type="button" className="secondary-button is-danger" onClick={remove}>Delete</button>
          </div>
        ) : (
          <div className="profile-editor-actions">
            <IconButton label="Move left" aria-disabled={index <= 0 || undefined} onClick={() => move(-1)}><ChevronLeft size={14} /></IconButton>
            <IconButton label="Move right" aria-disabled={index < 0 || index >= profiles.length - 1 || undefined} onClick={() => move(1)}><ChevronRight size={14} /></IconButton>
            <button
              ref={deleteButton}
              type="button"
              className="subtle-button profile-editor-delete"
              aria-expanded={confirmDelete ? false : undefined}
              onClick={() => {
                if (confirmDelete) setConfirming(true);
                else remove();
              }}
            >
              <Trash2 size={14} aria-hidden="true" />{confirmDelete ? "Delete…" : "Delete"}
            </button>
            <button type="button" className="secondary-button profile-editor-done" onClick={onClose}>Done</button>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
