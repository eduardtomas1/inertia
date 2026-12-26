import { useState, type ReactNode } from "react";
import { vi } from "vitest";

import {
  SidebarProfilesContext,
  type SidebarProfiles,
} from "../../src/renderer/src/components/sidebar/SidebarProfiles";
import type { ProfileActions } from "../../src/renderer/src/components/sidebar/profilePresentation";
import type { WorkScopeController } from "../../src/renderer/src/hooks/useWorkScope";
import {
  ALL_PROJECTS,
  resolveWorkScope,
  workScopeOrder,
  type WorkScope,
} from "../../src/renderer/src/utils/workScope";
import type { Project } from "../../src/shared/contracts";
import type { ProjectProfile } from "../../src/shared/project-profiles";

export const allProjectsScope: WorkScope = resolveWorkScope(ALL_PROJECTS, [], []);

export function projectScope(projects: readonly Project[], projectId: string): WorkScope {
  return resolveWorkScope({ kind: "project", projectId }, projects, []);
}

export function profileScope(projects: readonly Project[], profile: ProjectProfile): WorkScope {
  return resolveWorkScope({ kind: "profile", profileId: profile.id }, projects, [profile]);
}

export function fixedWorkScope(
  scope: WorkScope = allProjectsScope,
  profiles: readonly ProjectProfile[] = [],
  projects: readonly Project[] = [],
): WorkScopeController {
  return {
    resolved: true,
    scope,
    projects,
    profiles,
    order: workScopeOrder(profiles, scope),
    currentProjectId: scope.project?.id ?? null,
    select: vi.fn(),
    step: vi.fn(() => false),
    selectAt: vi.fn(() => false),
  };
}

export function profileActionSpies(): ProfileActions {
  return {
    create: vi.fn(() => Promise.resolve()),
    update: vi.fn(() => Promise.resolve()),
    setProject: vi.fn(() => Promise.resolve()),
    move: vi.fn(),
    remove: vi.fn(),
  };
}

export function fixedSidebarProfiles(overrides: Partial<SidebarProfiles> = {}): SidebarProfiles {
  return { platform: "linux", workScope: fixedWorkScope(), actions: profileActionSpies(), confirmDelete: true, ...overrides };
}

export function FixedSidebarProfiles({
  profiles,
  children,
}: {
  profiles?: SidebarProfiles;
  children: ReactNode;
}): React.JSX.Element {
  const [fallback] = useState(fixedSidebarProfiles);
  return <SidebarProfilesContext.Provider value={profiles ?? fallback}>{children}</SidebarProfilesContext.Provider>;
}

export function profile(
  id: string,
  name: string,
  projectIds: string[] = [],
  overrides: Partial<ProjectProfile> = {},
): ProjectProfile {
  return {
    id,
    name,
    color: "blue",
    projectIds,
    position: 0,
    createdAt: "2026-10-12T07:00:00.000Z",
    updatedAt: "2026-10-12T07:00:00.000Z",
    ...overrides,
  };
}
