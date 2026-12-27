import { describe, expect, it } from "vitest";

import {
  ALL_PROJECTS,
  adjacentWorkScope,
  parseStoredWorkScope,
  resolveWorkScope,
  workScopeDirection,
  workScopeIncludes,
  workScopeIndex,
  workScopeKey,
  workScopeOrder,
  workScopeProjectId,
  type WorkScopeSelection,
} from "../../src/renderer/src/utils/workScope";
import type { Project } from "../../src/shared/contracts";
import { profile } from "./work-scope-fixtures";

function project(id: string, workspaceKind?: Project["workspaceKind"]): Project {
  return { id, name: id.toUpperCase(), workspaceKind } as Project;
}

const projects = [project("studio"), project("site"), project("docs"), project("scratch", "scratch")];
const work = profile("work", "Work", ["studio", "site"]);
const personal = profile("personal", "Personal", ["docs", "scratch", "removed"], { position: 1 });
const profiles = [work, personal];
const inWork: WorkScopeSelection = { kind: "profile", profileId: "work" };
const inPersonal: WorkScopeSelection = { kind: "profile", profileId: "personal" };
const onlyStudio: WorkScopeSelection = { kind: "project", projectId: "studio" };

describe("resolving a work scope", () => {
  it("shows everything for all projects", () => {
    const scope = resolveWorkScope(ALL_PROJECTS, projects, profiles);
    expect(scope).toMatchObject({ key: "all", name: null, profile: null, project: null, projectIds: null });
    expect(workScopeIncludes(scope, "anything")).toBe(true);
  });

  it("limits a profile to the member projects that still exist", () => {
    const scope = resolveWorkScope(inPersonal, projects, profiles);
    expect(scope.key).toBe("profile:personal");
    expect(scope.name).toBe("Personal");
    expect(scope.profile).toBe(personal);
    expect([...scope.projectIds!]).toEqual(["docs", "scratch"]);
    expect(workScopeIncludes(scope, "docs")).toBe(true);
    expect(workScopeIncludes(scope, "studio")).toBe(false);
  });

  it("keeps chats without a project out of a profile that does not list them", () => {
    const scope = resolveWorkScope(inWork, projects, profiles);
    expect(workScopeIncludes(scope, "scratch")).toBe(false);
  });

  it("keeps chats without a project next to a single chosen project", () => {
    const scope = resolveWorkScope(onlyStudio, projects, profiles);
    expect(scope.name).toBe("STUDIO");
    expect(scope.project?.id).toBe("studio");
    expect([...scope.projectIds!]).toEqual(["studio", "scratch"]);
  });

  it("falls back to all projects when the chosen profile or project is gone", () => {
    expect(resolveWorkScope({ kind: "profile", profileId: "deleted" }, projects, profiles).key).toBe("all");
    expect(resolveWorkScope({ kind: "project", projectId: "deleted" }, projects, profiles).key).toBe("all");
    expect(resolveWorkScope({ kind: "project", projectId: "scratch" }, projects, profiles).key).toBe("all");
  });
});

describe("the project a new chat or command starts in", () => {
  it("follows the active project for all projects and a chosen project otherwise", () => {
    expect(workScopeProjectId(resolveWorkScope(ALL_PROJECTS, projects, profiles), projects, "site")).toBe("site");
    expect(workScopeProjectId(resolveWorkScope(onlyStudio, projects, profiles), projects, "site")).toBe("studio");
  });

  it("prefers the active project inside a profile, then the profile's first project", () => {
    const scope = resolveWorkScope(inWork, projects, profiles);
    expect(workScopeProjectId(scope, projects, "site")).toBe("site");
    expect(workScopeProjectId(scope, projects, "docs")).toBe("studio");
    expect(workScopeProjectId(resolveWorkScope(inPersonal, projects, profiles), projects, "scratch")).toBe("scratch");
    expect(workScopeProjectId(resolveWorkScope(inPersonal, projects, profiles), projects, "site")).toBe("docs");
    expect(workScopeProjectId(resolveWorkScope(inPersonal, projects, profiles), projects, null)).toBe("docs");
  });

  it("follows the active project once a chosen project is gone, and has none before projects load", () => {
    expect(workScopeProjectId(resolveWorkScope({ kind: "project", projectId: "deleted" }, projects, profiles), projects, "site")).toBe("site");
    expect(workScopeProjectId(resolveWorkScope(onlyStudio, [], profiles), [], null)).toBeNull();
  });

  it("never leaves a profile: chats without a project count when it has nothing else, and an empty one has none", () => {
    const loose = profile("loose", "Loose", ["removed", "scratch"]);
    expect(workScopeProjectId(resolveWorkScope({ kind: "profile", profileId: "loose" }, projects, [loose]), projects, "site")).toBe("scratch");
    const empty = profile("empty", "Empty");
    expect(workScopeProjectId(resolveWorkScope({ kind: "profile", profileId: "empty" }, projects, [empty]), projects, "site")).toBeNull();
  });
});

describe("the order of scopes", () => {
  const order = workScopeOrder(profiles, resolveWorkScope(inWork, projects, profiles));

  it("lists all projects first, then profiles, then a single chosen project", () => {
    expect(order.map(workScopeKey)).toEqual(["all", "profile:work", "profile:personal"]);
    expect(workScopeOrder(profiles, resolveWorkScope(onlyStudio, projects, profiles)).map(workScopeKey))
      .toEqual(["all", "profile:work", "profile:personal", "project:studio"]);
  });

  it("steps to the neighbour and wraps at both ends", () => {
    expect(adjacentWorkScope(order, ALL_PROJECTS, 1)).toEqual(inWork);
    expect(adjacentWorkScope(order, inWork, 1)).toEqual(inPersonal);
    expect(adjacentWorkScope(order, inPersonal, 1)).toEqual(ALL_PROJECTS);
    expect(adjacentWorkScope(order, ALL_PROJECTS, -1)).toEqual(inPersonal);
    expect(adjacentWorkScope([ALL_PROJECTS], ALL_PROJECTS, 1)).toEqual(ALL_PROJECTS);
    expect(adjacentWorkScope([], ALL_PROJECTS, -1)).toEqual(ALL_PROJECTS);
  });

  it("places a scope that left the order after every chip", () => {
    expect(workScopeIndex(order, inPersonal)).toBe(2);
    expect(workScopeIndex(order, onlyStudio)).toBe(3);
  });

  it("reads the direction of a switch from chip positions", () => {
    expect(workScopeDirection(order, ALL_PROJECTS, inPersonal)).toBe("forward");
    expect(workScopeDirection(order, inPersonal, inWork)).toBe("backward");
    expect(workScopeDirection(order, onlyStudio, inWork)).toBe("backward");
  });
});

describe("the remembered scope", () => {
  it("round-trips every kind of selection", () => {
    for (const selection of [ALL_PROJECTS, inWork, onlyStudio]) {
      expect(parseStoredWorkScope(workScopeKey(selection))).toEqual(selection);
    }
  });

  it("treats missing or unreadable values as all projects", () => {
    for (const raw of [null, "", "profile:", "project", "team:1", "{}"]) {
      expect(parseStoredWorkScope(raw)).toEqual(ALL_PROJECTS);
    }
  });
});
