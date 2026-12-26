import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WORK_SCOPE_STORAGE_KEY, useWorkScope } from "../../src/renderer/src/hooks/useWorkScope";
import type { AppSnapshot, ConversationShell, Project } from "../../src/shared/contracts";
import type { ProjectProfile } from "../../src/shared/project-profiles";
import { profile } from "./work-scope-fixtures";

const studio = { id: "studio", name: "Studio" } as Project;
const site = { id: "site", name: "Site" } as Project;
const docs = { id: "docs", name: "Docs" } as Project;
const work = profile("work", "Work", ["studio"]);
const personal = profile("personal", "Personal", ["site"], { position: 1 });
const chat = (id: string, projectId: string): ConversationShell => ({ id, projectId }) as ConversationShell;

function snapshot(overrides: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    projects: [studio, site],
    projectProfiles: [work, personal],
    conversations: [chat("in-studio", "studio"), chat("in-site", "site")],
    activeProjectId: "studio",
    activeConversationId: null,
    ...overrides,
  } as AppSnapshot;
}

const setProject = vi.fn<(profileId: string, projectId: string, included: boolean) => Promise<void>>();

function mount(initial: AppSnapshot | null = snapshot()) {
  return renderHook(({ state }) => useWorkScope(state, setProject), { initialProps: { state: initial } });
}

beforeEach(() => {
  window.localStorage.removeItem(WORK_SCOPE_STORAGE_KEY);
  setProject.mockReset();
  setProject.mockResolvedValue(undefined);
});

describe("the window's work scope", () => {
  it("starts on all projects and remembers the chosen profile", () => {
    const first = mount();
    expect(first.result.current.scope.key).toBe("all");
    expect(first.result.current.profiles).toEqual([work, personal]);
    expect(first.result.current.currentProjectId).toBe("studio");
    act(() => first.result.current.select({ kind: "profile", profileId: "work" }));
    expect(first.result.current.scope).toMatchObject({ key: "profile:work", name: "Work" });
    expect(window.localStorage.getItem(WORK_SCOPE_STORAGE_KEY)).toBe("profile:work");
    first.unmount();
    expect(mount().result.current.scope.key).toBe("profile:work");
  });

  it("keeps a remembered profile while the first snapshot is still loading", () => {
    window.localStorage.setItem(WORK_SCOPE_STORAGE_KEY, "profile:personal");
    const view = mount(null);
    expect(view.result.current.scope.key).toBe("all");
    expect(view.result.current.resolved).toBe(false);
    expect(window.localStorage.getItem(WORK_SCOPE_STORAGE_KEY)).toBe("profile:personal");
    view.rerender({ state: snapshot() });
    expect(view.result.current.scope.key).toBe("profile:personal");
    expect(view.result.current.resolved).toBe(true);
  });

  it("returns to all projects when the active profile is deleted", () => {
    const view = mount();
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({ state: snapshot({ projectProfiles: [{ ...personal, position: 0 }] }) });
    expect(view.result.current.scope.key).toBe("all");
    expect(window.localStorage.getItem(WORK_SCOPE_STORAGE_KEY)).toBe("all");
  });

  it("follows a profile's projects as they change", () => {
    const view = mount();
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    const widened: ProjectProfile = { ...work, projectIds: ["studio", "site"] };
    view.rerender({ state: snapshot({ projectProfiles: [widened, personal] }) });
    expect([...view.result.current.scope.projectIds!]).toEqual(["studio", "site"]);
    view.rerender({ state: snapshot({ projects: [site], projectProfiles: [{ ...widened, projectIds: ["site"] }, personal], activeProjectId: "site" }) });
    expect([...view.result.current.scope.projectIds!]).toEqual(["site"]);
    expect(view.result.current.scope.key).toBe("profile:work");
  });

  it("shows all projects when a chat outside the profile is opened", () => {
    const view = mount(snapshot({ activeConversationId: "in-studio" }));
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({ state: snapshot({ activeConversationId: "in-site", activeProjectId: "site" }) });
    expect(view.result.current.scope.key).toBe("all");
  });

  it("keeps the open chat open when switching to a profile that does not list it", () => {
    const state = snapshot({ activeConversationId: "in-site", activeProjectId: "site" });
    const view = mount(state);
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({ state: { ...state } });
    expect(view.result.current.scope.key).toBe("profile:work");
    view.rerender({ state: snapshot({ activeConversationId: "in-studio" }) });
    expect(view.result.current.scope.key).toBe("profile:work");
  });

  it("stays in the profile when the app moves on after the shown chat or project is gone", () => {
    const view = mount(snapshot({ activeConversationId: "in-studio" }));
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({
      state: snapshot({ conversations: [chat("in-site", "site")], activeConversationId: "in-site", activeProjectId: "site" }),
    });
    expect(view.result.current.scope.key).toBe("profile:work");

    const removed = mount(snapshot({ projects: [studio, site, docs], projectProfiles: [profile("work", "Work", ["studio", "docs"]), personal] }));
    act(() => removed.result.current.select({ kind: "profile", profileId: "work" }));
    removed.rerender({
      state: snapshot({
        projects: [site, docs],
        projectProfiles: [profile("work", "Work", ["docs"]), personal],
        conversations: [chat("in-site", "site")],
        activeConversationId: "in-site",
        activeProjectId: "site",
      }),
    });
    expect(removed.result.current.scope.key).toBe("profile:work");
    expect(setProject).not.toHaveBeenCalled();
  });

  it("narrows to a project that was just added while all projects are showing", () => {
    const view = mount();
    view.rerender({ state: snapshot({ projects: [studio, site, docs], activeProjectId: "docs" }) });
    expect(view.result.current.scope).toMatchObject({ key: "project:docs", name: "Docs" });
    expect(view.result.current.order.map((selection) => selection.kind)).toEqual(["all", "profile", "profile", "project"]);
    expect(setProject).not.toHaveBeenCalled();
  });

  it("adds a project that was just added to the profile being shown", async () => {
    const view = mount();
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    const added = snapshot({ projects: [studio, site, docs], activeProjectId: "docs" });
    view.rerender({ state: added });
    expect(setProject).toHaveBeenCalledExactlyOnceWith("work", "docs", true);
    await act(async () => { await Promise.resolve(); });
    expect(view.result.current.scope.key).toBe("profile:work");
    view.rerender({ state: { ...added, projectProfiles: [{ ...work, projectIds: ["studio", "docs"] }, personal] } });
    expect([...view.result.current.scope.projectIds!]).toEqual(["studio", "docs"]);
    expect(view.result.current.scope.key).toBe("profile:work");
    expect(setProject).toHaveBeenCalledOnce();
  });

  it("shows only the new project when the profile cannot take it", async () => {
    setProject.mockRejectedValue(new Error("A profile is limited to 500 projects."));
    const view = mount();
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({ state: snapshot({ projects: [studio, site, docs], activeProjectId: "docs" }) });
    await act(async () => { await Promise.resolve(); });
    expect(view.result.current.scope).toMatchObject({ key: "project:docs", name: "Docs" });
  });

  it("leaves the scope alone for a project added without being opened", () => {
    const view = mount();
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({ state: snapshot({ projects: [studio, site, docs] }) });
    expect(view.result.current.scope.key).toBe("profile:work");
    expect(setProject).not.toHaveBeenCalled();
  });

  it("steps through the chips with wrap-around and jumps by position", () => {
    const view = mount();
    const key = (): string => view.result.current.scope.key;
    let moved = false;
    act(() => { moved = view.result.current.step(1); });
    expect([moved, key()]).toEqual([true, "profile:work"]);
    act(() => { view.result.current.step(1); });
    act(() => { moved = view.result.current.step(1); });
    expect([moved, key()]).toEqual([true, "all"]);
    act(() => { view.result.current.step(-1); });
    expect(key()).toBe("profile:personal");
    act(() => { moved = view.result.current.selectAt(1); });
    expect([moved, key()]).toEqual([true, "profile:work"]);
    act(() => { moved = view.result.current.selectAt(3); });
    expect([moved, key()]).toEqual([false, "profile:work"]);
  });

  it("has nowhere to step without profiles", () => {
    const view = mount(snapshot({ projectProfiles: [] }));
    let moved = true;
    act(() => { moved = view.result.current.step(1); });
    expect(moved).toBe(false);
    expect(view.result.current.scope.key).toBe("all");
  });
});
