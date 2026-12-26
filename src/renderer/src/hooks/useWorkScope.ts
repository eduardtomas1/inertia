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

export function useWorkScope(snapshot: AppSnapshot | null): WorkScopeController {
  const [selection, setSelection] = useState(readStoredSelection);
  const projects = snapshot?.projects ?? NO_PROJECTS;
  const profiles = snapshot?.projectProfiles ?? NO_PROFILES;
  const scope = useMemo(() => resolveWorkScope(selection, projects, profiles), [profiles, projects, selection]);
  const select = useCallback((next: WorkScopeSelection): void => {
    setSelection(next);
    storeSelection(next);
  }, []);

  useEffect(() => {
    if (snapshot && workScopeKey(selection) !== scope.key) select(ALL_PROJECTS);
  }, [scope.key, select, selection, snapshot]);

  const knownProjectIdsRef = useRef<ReadonlySet<string> | null>(null);
  const openedConversationRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!snapshot) return;
    const known = knownProjectIdsRef.current;
    const current = new Set(snapshot.projects.filter(({ workspaceKind }) => workspaceKind !== "scratch").map(({ id }) => id));
    knownProjectIdsRef.current = current;
    const previousConversationId = openedConversationRef.current;
    openedConversationRef.current = snapshot.activeConversationId;
    const activeProjectId = snapshot.activeProjectId;
    if (known && activeProjectId && current.has(activeProjectId) && !known.has(activeProjectId)) {
      select({ kind: "project", projectId: activeProjectId });
      return;
    }
    if (previousConversationId === undefined || previousConversationId === snapshot.activeConversationId) return;
    const opened = snapshot.conversations.find(({ id }) => id === snapshot.activeConversationId);
    if (opened && !workScopeIncludes(scope, opened.projectId)) select(ALL_PROJECTS);
  }, [scope, select, snapshot]);

  const order = useMemo(() => workScopeOrder(profiles, scope), [profiles, scope]);
  const currentProjectId = workScopeProjectId(scope, projects, snapshot?.activeProjectId ?? null);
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
