import type { Project } from "@shared/contracts";
import type { ProjectProfile } from "@shared/project-profiles";

export type WorkScopeSelection =
  | { kind: "all" }
  | { kind: "profile"; profileId: string }
  | { kind: "project"; projectId: string };

export const ALL_PROJECTS: WorkScopeSelection = Object.freeze({ kind: "all" });
export const ALL_PROJECTS_LABEL = "All projects";

export interface WorkScope {
  selection: WorkScopeSelection;
  key: string;
  name: string | null;
  profile: ProjectProfile | null;
  project: Project | null;
  projectIds: ReadonlySet<string> | null;
}

const ALL_PROJECTS_SCOPE: WorkScope = Object.freeze({
  selection: ALL_PROJECTS,
  key: "all",
  name: null,
  profile: null,
  project: null,
  projectIds: null,
});

export function workScopeKey(selection: WorkScopeSelection): string {
  if (selection.kind === "profile") return `profile:${selection.profileId}`;
  if (selection.kind === "project") return `project:${selection.projectId}`;
  return "all";
}

function isScratch(project: Pick<Project, "workspaceKind">): boolean {
  return project.workspaceKind === "scratch";
}

export function resolveWorkScope(
  selection: WorkScopeSelection,
  projects: readonly Project[],
  profiles: readonly ProjectProfile[],
): WorkScope {
  if (selection.kind === "profile") {
    const profile = profiles.find(({ id }) => id === selection.profileId);
    if (!profile) return ALL_PROJECTS_SCOPE;
    const known = new Set(projects.map(({ id }) => id));
    return {
      selection,
      key: workScopeKey(selection),
      name: profile.name,
      profile,
      project: null,
      projectIds: new Set(profile.projectIds.filter((id) => known.has(id))),
    };
  }
  if (selection.kind === "project") {
    const project = projects.find(({ id }) => id === selection.projectId);
    if (!project || isScratch(project)) return ALL_PROJECTS_SCOPE;
    return {
      selection,
      key: workScopeKey(selection),
      name: project.name,
      profile: null,
      project,
      projectIds: new Set([project.id, ...projects.filter(isScratch).map(({ id }) => id)]),
    };
  }
  return ALL_PROJECTS_SCOPE;
}

export function workScopeIncludes(scope: Pick<WorkScope, "projectIds">, projectId: string): boolean {
  return scope.projectIds === null || scope.projectIds.has(projectId);
}

export function workScopeProjectId(
  scope: WorkScope,
  projects: readonly Project[],
  activeProjectId: string | null,
): string | null {
  if (scope.project) return scope.project.id;
  if (!scope.profile) return activeProjectId;
  if (activeProjectId && workScopeIncludes(scope, activeProjectId)) return activeProjectId;
  const members = projects.filter(({ id }) => workScopeIncludes(scope, id));
  const regular = new Set(members.filter((project) => !isScratch(project)).map(({ id }) => id));
  return scope.profile.projectIds.find((id) => regular.has(id)) ?? members[0]?.id ?? null;
}

export function workScopeOrder(
  profiles: readonly ProjectProfile[],
  scope: Pick<WorkScope, "selection" | "project">,
): WorkScopeSelection[] {
  return [
    ALL_PROJECTS,
    ...profiles.map(({ id }): WorkScopeSelection => ({ kind: "profile", profileId: id })),
    ...(scope.project ? [scope.selection] : []),
  ];
}

export function workScopeIndex(order: readonly WorkScopeSelection[], selection: WorkScopeSelection): number {
  const key = workScopeKey(selection);
  const index = order.findIndex((candidate) => workScopeKey(candidate) === key);
  return index < 0 ? order.length : index;
}

export function adjacentWorkScope(
  order: readonly WorkScopeSelection[],
  current: WorkScopeSelection,
  step: 1 | -1,
): WorkScopeSelection {
  if (order.length === 0) return ALL_PROJECTS;
  const index = workScopeIndex(order, current);
  return order[(index + step + order.length) % order.length] ?? ALL_PROJECTS;
}

export type WorkScopeDirection = "forward" | "backward";

export function workScopeDirection(
  order: readonly WorkScopeSelection[],
  from: WorkScopeSelection,
  to: WorkScopeSelection,
): WorkScopeDirection {
  return workScopeIndex(order, to) >= workScopeIndex(order, from) ? "forward" : "backward";
}

export function parseStoredWorkScope(raw: string | null): WorkScopeSelection {
  if (!raw) return ALL_PROJECTS;
  const separator = raw.indexOf(":");
  const kind = separator < 0 ? raw : raw.slice(0, separator);
  const id = separator < 0 ? "" : raw.slice(separator + 1);
  if (kind === "profile" && id) return { kind: "profile", profileId: id };
  if (kind === "project" && id) return { kind: "project", projectId: id };
  return ALL_PROJECTS;
}
