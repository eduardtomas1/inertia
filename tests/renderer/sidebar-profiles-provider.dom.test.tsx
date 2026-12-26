import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  SidebarProfilesProvider,
  useSidebarProfiles,
} from "../../src/renderer/src/components/sidebar/SidebarProfiles";
import { WORK_SCOPE_STORAGE_KEY } from "../../src/renderer/src/hooks/useWorkScope";
import { profileShortcutHandler } from "../../src/renderer/src/utils/profileShortcuts";
import type { AppSnapshot, Project } from "../../src/shared/contracts";
import { profile } from "./work-scope-fixtures";

const studio = { id: "studio", name: "Studio" } as Project;
const site = { id: "site", name: "Site" } as Project;
const work = profile("work", "Work", ["studio"]);
const personal = profile("personal", "Personal", ["site"], { position: 1 });
const snapshot = {
  projects: [studio, site],
  projectProfiles: [work, personal],
  conversations: [],
  activeProjectId: "site",
  activeConversationId: null,
  settings: { confirmDestructiveActions: true },
} as unknown as AppSnapshot;

function mount(run = vi.fn(() => Promise.resolve()), state: AppSnapshot | null = snapshot) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SidebarProfilesProvider platform="darwin" snapshot={state} run={run}>{children}</SidebarProfilesProvider>
  );
  return { run, view: renderHook(() => useSidebarProfiles(), { wrapper }) };
}

beforeEach(() => {
  window.localStorage.removeItem(WORK_SCOPE_STORAGE_KEY);
});

describe("profiles provided to the sidebar", () => {
  it("resolves the window's scope from the snapshot", () => {
    const { view } = mount();
    expect(view.result.current.platform).toBe("darwin");
    expect(view.result.current.workScope.scope.key).toBe("all");
    expect(view.result.current.workScope.profiles).toEqual([work, personal]);
    expect(view.result.current.workScope.projects).toEqual([studio, site]);
    expect(view.result.current.workScope.currentProjectId).toBe("site");
    act(() => view.result.current.workScope.select({ kind: "profile", profileId: "work" }));
    expect(view.result.current.workScope.scope.key).toBe("profile:work");
    expect(view.result.current.workScope.currentProjectId).toBe("studio");
  });

  it("sends each profile change as a quiet runtime command", () => {
    const { run, view } = mount();
    const draft = { name: "Client", color: "green" as const, projectIds: ["studio"] };
    void view.result.current.actions.create("new", draft);
    void view.result.current.actions.update("work", { name: "Office" });
    void view.result.current.actions.setProject("work", "site", true);
    void view.result.current.actions.setProject("work", "studio", false);
    view.result.current.actions.move("work", 1);
    view.result.current.actions.remove("work");
    expect(run.mock.calls).toEqual([
      ["project-profile.create", { type: "project-profile.create", payload: { profileId: "new", ...draft } }, { passive: true }],
      ["project-profile.update", { type: "project-profile.update", payload: { profileId: "work", name: "Office" } }, { passive: true }],
      ["project-profile.project.add", { type: "project-profile.project.add", payload: { profileId: "work", projectId: "site" } }, { passive: true }],
      ["project-profile.project.remove", { type: "project-profile.project.remove", payload: { profileId: "work", projectId: "studio" } }, { passive: true }],
      ["project-profile.move", { type: "project-profile.move", payload: { profileId: "work", offset: 1 } }, { passive: true }],
      ["project-profile.delete", { type: "project-profile.delete", payload: { profileId: "work" } }, { passive: true }],
    ]);
  });

  it("tells the caller when a create, an edit or a project change is refused, and leaves the rest to the runtime's notice", async () => {
    const refused = new Error("Profiles are limited to 24.");
    const { view } = mount(vi.fn(() => Promise.reject(refused)));
    await expect(view.result.current.actions.create("new", { name: "Client", color: "green", projectIds: [] })).rejects.toBe(refused);
    await expect(view.result.current.actions.setProject("work", "site", true)).rejects.toBe(refused);
    await expect(view.result.current.actions.update("work", { name: "Office" })).rejects.toBe(refused);
    expect(() => view.result.current.actions.move("work", -1)).not.toThrow();
    expect(() => view.result.current.actions.remove("work")).not.toThrow();
    await act(async () => { await Promise.resolve(); });
  });

  it("asks before deleting unless the user turned confirmations off", () => {
    expect(mount().view.result.current.confirmDelete).toBe(true);
    const relaxed = { ...snapshot, settings: { confirmDestructiveActions: false } } as unknown as AppSnapshot;
    expect(mount(undefined, relaxed).view.result.current.confirmDelete).toBe(false);
    expect(mount(undefined, null).view.result.current.confirmDelete).toBe(true);
  });

  it("answers the profile shortcuts while it is mounted", () => {
    const { view } = mount();
    act(() => { expect(profileShortcutHandler()?.({ kind: "index", index: 2 })).toBe(true); });
    expect(view.result.current.workScope.scope.key).toBe("profile:personal");
    act(() => { expect(profileShortcutHandler()?.({ kind: "step", step: 1 })).toBe(true); });
    expect(view.result.current.workScope.scope.key).toBe("all");
    act(() => { expect(profileShortcutHandler()?.({ kind: "index", index: 7 })).toBe(false); });
    view.unmount();
    expect(profileShortcutHandler()).toBeNull();
  });

  it("refuses to be read outside its provider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Reader(): null {
      useSidebarProfiles();
      return null;
    }
    expect(() => render(<Reader />)).toThrow("Profiles are only available inside SidebarProfilesProvider.");
    error.mockRestore();
  });
});
