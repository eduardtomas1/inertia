import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import clsx from "clsx";
import { Layers, Plus } from "lucide-react";

import type { Project } from "@shared/contracts";
import {
  MAX_PROJECT_PROFILES,
  nextProjectProfileColor,
  nextProjectProfileName,
  projectProfileInitial,
  type ProjectProfile,
} from "@shared/project-profiles";
import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { failedDialog } from "../surfaceFailure";
import {
  combineStatusRollups,
  profileSignal,
  profileStatusSummary,
  type ProfileStatusRollup,
} from "../../utils/profileStatus";
import { createSurfaceLoader } from "../../utils/surfaceLoader";
import { useSidebarRequest } from "../../utils/sidebarRequests";
import {
  ALL_PROJECTS,
  ALL_PROJECTS_LABEL,
  workScopeKey,
  type WorkScope,
  type WorkScopeSelection,
} from "../../utils/workScope";
import { TooltipButton } from "../TooltipButton";
import { profileTintStyle, type ProfileActions } from "./profilePresentation";
import { ProjectMark } from "./ProjectMark";
import "./profile-chips.css";

export const PROFILE_PILL_HOLD_MS = 550;
export const PROFILE_PILL_EXIT_MS = 200;
const EDIT_HINT = "Double-click or right-click to edit";

const loadProfileEditor = createSurfaceLoader(async () => ({
  default: (await import("./ProfileEditor")).ProfileEditor,
}));

function ScopeAvatar({ scope }: { scope: Pick<WorkScope, "profile" | "project"> }): React.JSX.Element {
  if (scope.profile) {
    return (
      <span className="profile-avatar has-project-tint" style={profileTintStyle(scope.profile.color)} aria-hidden="true">
        {projectProfileInitial(scope.profile.name)}
      </span>
    );
  }
  return (
    <span className="profile-avatar" aria-hidden="true">
      {scope.project ? <ProjectMark project={scope.project} size={16} /> : <Layers size={14} />}
    </span>
  );
}

export function ProfileLabelPill({ scope, resolved }: { scope: WorkScope; resolved: boolean }): React.JSX.Element | null {
  const [pill, setPill] = useState<{ key: string; leaving: boolean } | null>(null);
  const key = resolved ? scope.key : null;
  const shownKey = useRef(key);
  useEffect(() => {
    const previousKey = shownKey.current;
    if (previousKey === key) return;
    shownKey.current = key;
    if (previousKey === null || key === null) return;
    setPill({ key, leaving: false });
    const leave = window.setTimeout(() => setPill({ key, leaving: true }), PROFILE_PILL_HOLD_MS);
    const remove = window.setTimeout(() => setPill(null), PROFILE_PILL_HOLD_MS + PROFILE_PILL_EXIT_MS);
    return () => {
      window.clearTimeout(leave);
      window.clearTimeout(remove);
    };
  }, [key]);
  if (!pill) return null;
  return (
    <div className={clsx("profile-label-pill", pill.leaving && "is-leaving")} key={pill.key} aria-hidden="true">
      <ScopeAvatar scope={scope} />
      <span className="profile-label-pill-name">{scope.name ?? ALL_PROJECTS_LABEL}</span>
    </div>
  );
}

interface ChipModel {
  key: string;
  selection: WorkScopeSelection;
  name: string;
  profile: ProjectProfile | null;
  project: Project | null;
  rollup: ProfileStatusRollup | null;
}

export function ProfileChips({
  scope,
  profiles,
  rollups,
  disabled,
  editingId = null,
  shortcutLabel,
  rowRef,
  setChip,
  onSelect,
  onEdit,
  onCreate,
  onPrepareCreate,
  onKeyDown,
}: {
  scope: WorkScope;
  profiles: readonly ProjectProfile[];
  rollups: ReadonlyMap<string, ProfileStatusRollup>;
  disabled: boolean;
  editingId?: string | null;
  shortcutLabel?: (index: number) => string | undefined;
  rowRef?: Ref<HTMLDivElement>;
  setChip?: (key: string, node: HTMLButtonElement | null) => void;
  onSelect: (selection: WorkScopeSelection) => void;
  onEdit?: (profile: ProjectProfile) => void;
  onCreate?: () => void;
  onPrepareCreate?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}): React.JSX.Element {
  const chips = useMemo<ChipModel[]>(() => [
    { key: "all", selection: ALL_PROJECTS, name: ALL_PROJECTS_LABEL, profile: null, project: null, rollup: combineStatusRollups(rollups, null) },
    ...profiles.map((profile): ChipModel => ({
      key: `profile:${profile.id}`,
      selection: { kind: "profile", profileId: profile.id },
      name: profile.name,
      profile,
      project: null,
      rollup: combineStatusRollups(rollups, profile.projectIds),
    })),
    ...(scope.project ? [{
      key: scope.key,
      selection: scope.selection,
      name: scope.project.name,
      profile: null,
      project: scope.project,
      rollup: null,
    }] : []),
  ], [profiles, rollups, scope.key, scope.project, scope.selection]);
  const atLimit = profiles.length >= MAX_PROJECT_PROFILES;
  const announcement = scope.name ? `Showing ${scope.name}` : "Showing all projects";
  return (
    <div
      ref={rowRef}
      className="sidebar-profile-row"
      role="toolbar"
      aria-label="Profiles"
      onKeyDown={onKeyDown}
    >
      <div
        className="sidebar-profile-chips"
        data-profile-swipe-exempt=""
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {chips.map((chip, index) => {
          const active = chip.key === scope.key;
          const signal = !active && chip.rollup ? profileSignal(chip.rollup) : null;
          const summary = chip.rollup ? profileStatusSummary(chip.rollup) : "";
          const profile = disabled || !onEdit ? null : chip.profile;
          const edit = profile ? (): void => onEdit?.(profile) : undefined;
          const tooltip = active && edit
            ? `${chip.name} · ${EDIT_HINT}`
            : chip.project
              ? `${chip.name} · Only this project`
              : summary ? `${chip.name} · ${summary}` : chip.name;
          return (
            <TooltipButton
              key={chip.key}
              ref={(node) => setChip?.(chip.key, node)}
              type="button"
              className={clsx("profile-chip", chip.profile && "has-project-tint", active && "is-active")}
              style={chip.profile ? profileTintStyle(chip.profile.color) : undefined}
              tooltip={tooltip}
              shortcut={shortcutLabel?.(index)}
              aria-label={chip.name}
              aria-pressed={active}
              aria-haspopup={edit ? "dialog" : undefined}
              aria-expanded={edit ? editingId === chip.profile?.id : undefined}
              tabIndex={active ? 0 : -1}
              data-profile-chip={chip.key}
              data-profile-signal={signal ?? undefined}
              onClick={() => { if (!active) onSelect(chip.selection); }}
              onDoubleClick={edit}
              onContextMenu={edit && ((event) => {
                event.preventDefault();
                edit();
              })}
              onKeyDown={edit && ((event) => {
                if (event.key !== "F2" && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
                event.preventDefault();
                event.stopPropagation();
                edit();
              })}
            >
              {chip.profile
                ? <span aria-hidden="true">{projectProfileInitial(chip.profile.name)}</span>
                : chip.project ? <ProjectMark project={chip.project} size={16} /> : <Layers size={14} aria-hidden="true" />}
              {signal && <span className="profile-chip-dot" aria-hidden="true" />}
            </TooltipButton>
          );
        })}
      </div>
      <TooltipButton
        type="button"
        className="profile-chip profile-chip-add"
        tooltip={atLimit ? `Profiles are limited to ${MAX_PROJECT_PROFILES}` : "New profile"}
        describeTooltip={atLimit}
        aria-label="New profile"
        aria-disabled={atLimit || undefined}
        disabled={disabled}
        tabIndex={-1}
        onPointerEnter={onPrepareCreate}
        onFocus={onPrepareCreate}
        onClick={onCreate}
      >
        <Plus size={14} aria-hidden="true" />
      </TooltipButton>
      <span className="visually-hidden" role="status" aria-live="polite">{announcement}</span>
    </div>
  );
}

export function ProfileChipRow({
  scope,
  profiles,
  projects,
  rollups,
  disabled,
  confirmDelete,
  editingId,
  shortcutLabel,
  actions,
  onSelect,
  onEditingChange,
}: {
  scope: WorkScope;
  profiles: readonly ProjectProfile[];
  projects: readonly Project[];
  rollups: ReadonlyMap<string, ProfileStatusRollup>;
  disabled: boolean;
  confirmDelete: boolean;
  editingId: string | null;
  shortcutLabel?: (index: number) => string | undefined;
  actions: ProfileActions;
  onSelect: (selection: WorkScopeSelection) => void;
  onEditingChange: (profileId: string | null) => void;
}): React.JSX.Element {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const rowRef = useRef<HTMLDivElement>(null);
  const ProfileEditor = useLoadedSurface(loadProfileEditor, editingId !== null, failedDialog("The profile editor"));
  const editing = editingId ? profiles.find(({ id }) => id === editingId) : undefined;

  useEffect(() => {
    if (!pendingId || !profiles.some(({ id }) => id === pendingId)) return;
    setPendingId(null);
    onSelect({ kind: "profile", profileId: pendingId });
    onEditingChange(pendingId);
  }, [onEditingChange, onSelect, pendingId, profiles]);

  useEffect(() => { setPendingId(null); }, [scope.key]);

  useEffect(() => {
    if (editingId && scope.profile?.id !== editingId) onEditingChange(null);
  }, [editingId, onEditingChange, scope.profile?.id]);

  useLayoutEffect(() => {
    chipRefs.current.get(scope.key)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [scope.key]);

  const atLimit = profiles.length >= MAX_PROJECT_PROFILES;
  const create = (): void => {
    if (atLimit || pendingId) return;
    const profileId = crypto.randomUUID();
    setPendingId(profileId);
    actions.create(profileId, {
      name: nextProjectProfileName(profiles),
      color: nextProjectProfileColor(profiles),
      projectIds: scope.project ? [scope.project.id] : [],
    }).catch(() => {
      setPendingId((pending) => (pending === profileId ? null : pending));
    });
  };
  const latestCreate = useRef(create);
  useLayoutEffect(() => { latestCreate.current = create; });
  const createOnRequest = useCallback(() => latestCreate.current(), []);
  useSidebarRequest("new-profile", disabled || atLimit ? null : createOnRequest);

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const buttons = [...(rowRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0
      : event.key === "End" ? buttons.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  const removeEditing = (): void => {
    if (!editing) return;
    actions.remove(editing.id);
    onEditingChange(null);
    onSelect(ALL_PROJECTS);
    chipRefs.current.get(workScopeKey(ALL_PROJECTS))?.focus({ preventScroll: true });
  };

  return (
    <>
      <ProfileChips
        scope={scope}
        profiles={profiles}
        rollups={rollups}
        disabled={disabled}
        editingId={editingId}
        shortcutLabel={shortcutLabel}
        rowRef={rowRef}
        setChip={(key, node) => {
          if (node) chipRefs.current.set(key, node);
          else chipRefs.current.delete(key);
        }}
        onSelect={onSelect}
        onEdit={(profile) => {
          onSelect({ kind: "profile", profileId: profile.id });
          onEditingChange(profile.id);
        }}
        onCreate={create}
        onPrepareCreate={() => void loadProfileEditor()}
        onKeyDown={moveFocus}
      />
      {editing && ProfileEditor && (
        <ProfileEditor
          key={editing.id}
          profile={editing}
          profiles={profiles}
          projects={projects}
          trigger={chipRefs.current.get(workScopeKey({ kind: "profile", profileId: editing.id })) ?? null}
          actions={actions}
          confirmDelete={confirmDelete}
          onClose={() => onEditingChange(null)}
          onDelete={removeEditing}
        />
      )}
    </>
  );
}
