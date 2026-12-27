import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  useAsyncOperationQueue,
  useAuthoritativeConversationCreateQueue,
  useWorkspaceAuthorityCommandQueue,
} from "../../src/renderer/src/hooks/useConversationSelectionQueue";
import { WORK_SCOPE_STORAGE_KEY, useWorkScope } from "../../src/renderer/src/hooks/useWorkScope";
import type { AppSnapshot, ConversationShell, Project, ServerEvent } from "../../src/shared/contracts";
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
  return renderHook(({ state }) => useWorkScope(state, state?.activeProjectId ?? null, setProject), { initialProps: { state: initial } });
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

  describe("when an opened chat arrives late", () => {
    const run = vi.fn<() => Promise<ServerEvent>>();
    const start = snapshot({ activeConversationId: "in-studio" });
    const siteOpen = { activeConversationId: "in-site", activeProjectId: "site" };

    function mountWithQueue(initial = start) {
      run.mockReset();
      run.mockReturnValue(new Promise(() => undefined));
      const view = renderHook(({ state }) => {
        const enqueue = useAsyncOperationQueue();
        const send = useWorkspaceAuthorityCommandQueue(run, state, enqueue);
        const create = useAuthoritativeConversationCreateQueue(run, state, enqueue);
        return { scope: useWorkScope(state, state?.activeProjectId ?? null, setProject), send, create };
      }, { initialProps: { state: initial } });
      const choose = (profileId: string | null): void => act(() => {
        view.result.current.scope.select(profileId ? { kind: "profile", profileId } : { kind: "all" });
      });
      const open = (conversationId: string): Promise<unknown> => {
        let sent!: Promise<unknown>;
        act(() => {
          sent = view.result.current.send("conversation.select", { type: "conversation.select", payload: { conversationId } });
          sent.catch(() => undefined);
        });
        return sent;
      };
      return { ...view, choose, open, key: () => view.result.current.scope.scope.key };
    }

    it("keeps the profile chosen after the chat was opened", () => {
      const view = mountWithQueue();
      void view.open("in-site");
      view.choose("work");
      view.rerender({ state: snapshot(siteOpen) });
      expect(view.key()).toBe("profile:work");
      expect(window.localStorage.getItem(WORK_SCOPE_STORAGE_KEY)).toBe("profile:work");
    });

    it("shows all projects when the chat was opened after the profile was chosen", () => {
      const view = mountWithQueue();
      view.choose("work");
      void view.open("in-site");
      view.rerender({ state: snapshot(siteOpen) });
      expect(view.key()).toBe("all");
    });

    it("tells apart a chat opened before the switch and one opened after it", () => {
      const view = mountWithQueue(snapshot({
        projects: [studio, site, docs],
        conversations: [chat("in-studio", "studio"), chat("in-site", "site"), chat("in-docs", "docs")],
        activeConversationId: "in-studio",
      }));
      const later = (conversationId: string, projectId: string) => snapshot({
        projects: [studio, site, docs],
        conversations: [chat("in-studio", "studio"), chat("in-site", "site"), chat("in-docs", "docs")],
        activeConversationId: conversationId,
        activeProjectId: projectId,
      });
      void view.open("in-site");
      view.choose("work");
      void view.open("in-docs");
      view.rerender({ state: later("in-site", "site") });
      expect(view.key()).toBe("profile:work");
      view.rerender({ state: later("in-docs", "docs") });
      expect(view.key()).toBe("all");
    });

    it("keeps the profile chosen while a new chat elsewhere was being created", () => {
      const view = mountWithQueue();
      act(() => {
        void view.result.current.create("conversation.create", {
          type: "conversation.create",
          payload: { projectId: "site", title: "New chat" },
        });
      });
      view.choose("work");
      view.rerender({
        state: snapshot({ conversations: [...start.conversations, chat("new", "site")], activeConversationId: "new", activeProjectId: "site" }),
      });
      expect(view.key()).toBe("profile:work");
    });

    it("forgets a chat that could not be opened", async () => {
      const view = mountWithQueue();
      run.mockRejectedValueOnce(new Error("The runtime refused."));
      const refused = view.open("in-site");
      view.choose("work");
      await act(async () => { await refused.catch(() => undefined); });
      view.rerender({ state: snapshot(siteOpen) });
      expect(view.key()).toBe("all");
    });

    it("keeps all projects chosen while a project was being added", () => {
      const view = mountWithQueue();
      view.choose("work");
      act(() => {
        void view.result.current.send("project.create", { type: "project.create", payload: { name: "Docs", path: "/work/docs" } });
      });
      view.choose(null);
      view.rerender({ state: snapshot({ projects: [studio, site, docs], activeProjectId: "docs" }) });
      expect(view.key()).toBe("all");
      expect(setProject).not.toHaveBeenCalled();
    });
  });

  it("keeps a later choice when the profile turns out not to take the new project", async () => {
    let refuse = (): void => undefined;
    setProject.mockReturnValue(new Promise((_resolve, reject) => { refuse = () => reject(new Error("full")); }));
    const view = mount();
    act(() => view.result.current.select({ kind: "profile", profileId: "work" }));
    view.rerender({ state: snapshot({ projects: [studio, site, docs], activeProjectId: "docs" }) });
    act(() => view.result.current.select({ kind: "profile", profileId: "personal" }));
    await act(async () => { refuse(); await Promise.resolve(); });
    expect(view.result.current.scope.key).toBe("profile:personal");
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
