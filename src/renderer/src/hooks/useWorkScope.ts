import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AppSnapshot, Project } from "@shared/contracts";
import type { ProjectProfile } from "@shared/project-profiles";
import {
  ALL_PROJECTS,
  adjacentWorkScope,
  parseStoredWorkScope,
  resolveWorkScope,
  workScopeIncludes,
  workScopeKey,
  workScopeOrder,
  workScopeProjectId,
  type WorkScope,
  type WorkScopeSelection,
} from "../utils/workScope";
import { overruleWorkOpenings, settleWorkOpening } from "../utils/workOpenings";

export const WORK_SCOPE_STORAGE_KEY = "inertia:sidebar:work-scope:v1";

const NO_PROJECTS: readonly Project[] = [];
const NO_PROFILES: readonly ProjectProfile[] = [];

function readStoredSelection(): WorkScopeSelection {
  try {
    return parseStoredWorkScope(window.localStorage.getItem(WORK_SCOPE_STORAGE_KEY));
  } catch {
    return ALL_PROJECTS;
  }
}

function storeSelection(selection: WorkScopeSelection): void {
  try {
    window.localStorage.setItem(WORK_SCOPE_STORAGE_KEY, workScopeKey(selection));
  } catch {
    return;
  }
}

export interface WorkScopeController {
  resolved: boolean;
  scope: WorkScope;
  projects: readonly Project[];
  profiles: readonly ProjectProfile[];
  order: readonly WorkScopeSelection[];
  currentProjectId: string | null;
  select: (selection: WorkScopeSelection) => void;
  step: (step: 1 | -1) => boolean;
  selectAt: (index: number) => boolean;
}

interface ShownWork {
  projectId: string | null;
  conversationId: string | null;
}

function leftBehind(shown: ShownWork, snapshot: AppSnapshot): boolean {
  return (shown.conversationId !== null && !snapshot.conversations.some(({ id }) => id === shown.conversationId))
    || (shown.projectId !== null && !snapshot.projects.some(({ id }) => id === shown.projectId));
}

function listedProjectIds(projects: readonly Project[]): ReadonlySet<string> {
  return new Set(projects.filter(({ workspaceKind }) => workspaceKind !== "scratch").map(({ id }) => id));
}

export function useWorkScope(
  snapshot: AppSnapshot | null,
  openProjectId: string | null,
  setProfileProject: (profileId: string, projectId: string, included: boolean) => Promise<void>,
): WorkScopeController {
  const [selection, setSelection] = useState(readStoredSelection);
  const projects = snapshot?.projects ?? NO_PROJECTS;
  const profiles = snapshot?.projectProfiles ?? NO_PROFILES;
  const scope = useMemo(() => resolveWorkScope(selection, projects, profiles), [profiles, projects, selection]);
  const show = useCallback((next: WorkScopeSelection): void => {
    setSelection(next);
    storeSelection(next);
  }, []);
  const choices = useRef(0);
  const select = useCallback((next: WorkScopeSelection): void => {
    choices.current += 1;
    overruleWorkOpenings();
    show(next);
  }, [show]);

  useEffect(() => {
    if (snapshot && workScopeKey(selection) !== scope.key) show(ALL_PROJECTS);
  }, [scope.key, selection, show, snapshot]);

  const listedIds = useMemo(() => listedProjectIds(projects), [projects]);
  const knownProjectIdsRef = useRef<ReadonlySet<string> | null>(null);
  const shownRef = useRef<ShownWork | null>(null);
  useEffect(() => {
    if (!snapshot) return;
    const known = knownProjectIdsRef.current;
    knownProjectIdsRef.current = listedIds;
    const shown = shownRef.current;
    const { activeProjectId, activeConversationId } = snapshot;
    shownRef.current = { projectId: activeProjectId, conversationId: activeConversationId };
    if (known && activeProjectId && listedIds.has(activeProjectId) && !known.has(activeProjectId)) {
      const added: WorkScopeSelection = { kind: "project", projectId: activeProjectId };
      if (settleWorkOpening("new-project").overruled) return;
      if (scope.profile) {
        const choice = choices.current;
        setProfileProject(scope.profile.id, activeProjectId, true).catch(() => {
          if (choices.current === choice) show(added);
        });
      } else {
        show(added);
      }
      return;
    }
    if (!shown || shown.conversationId === activeConversationId) return;
    const opened = snapshot.conversations.find(({ id }) => id === activeConversationId);
    if (!opened) return;
    const { overruled } = settleWorkOpening(`conversation:${opened.id}`, `project:${opened.projectId}`);
    if (overruled || leftBehind(shown, snapshot)) return;
    if (!workScopeIncludes(scope, opened.projectId)) show(ALL_PROJECTS);
  }, [listedIds, scope, setProfileProject, show, snapshot]);

  const order = useMemo(() => workScopeOrder(profiles, scope), [profiles, scope]);
  const currentProjectId = workScopeProjectId(scope, projects, openProjectId);
  const resolved = snapshot !== null;
  return useMemo(() => ({
    resolved,
    scope,
    projects,
    profiles,
    order,
    currentProjectId,
    select,
    step: (step) => {
      const next = adjacentWorkScope(order, scope.selection, step);
      if (workScopeKey(next) === scope.key) return false;
      select(next);
      return true;
    },
    selectAt: (index) => {
      const next = order[index];
      if (!next) return false;
      select(next);
      return true;
    },
  }), [currentProjectId, order, profiles, projects, resolved, scope, select]);
}
