import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import { requestInSidebar } from "../../src/renderer/src/utils/sidebarRequests";
import type { ConversationShell, Project } from "../../src/shared/contracts";
import type { ProjectProfile } from "../../src/shared/project-profiles";
import {
  conversation,
  searchField,
  project as studio,
  renderSidebar,
  SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
  snapshot,
} from "./sidebar-work-fixtures";
import { profile, profileActionSpies } from "./work-scope-fixtures";

const site: Project = { ...studio, id: "project-site", name: "Website", path: "/workspace/site" };
const docs: Project = { ...studio, id: "project-docs", name: "Docs", path: "/workspace/docs" };
const scratch: Project = { ...studio, id: "project-scratch", name: "No project", workspaceKind: "scratch" };
const projects = [studio, site, docs, scratch];
const now = new Date();
const settledAt = now.toISOString();
const earlier = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);

const chats: ConversationShell[] = [
  conversation("studio-open", "Studio review", now),
  conversation("studio-done", "Studio cleanup", now, { settledAt }),
  conversation("site-open", "Site launch", earlier(1), { projectId: site.id }),
  conversation("site-done-1", "Site audit", now, { projectId: site.id, settledAt }),
  conversation("site-done-2", "Site redirects", now, { projectId: site.id, settledAt }),
  conversation("docs-open", "Docs outline", earlier(2), { projectId: docs.id }),
  conversation("free-open", "Loose idea", earlier(3), { projectId: scratch.id }),
];

const work = profile("work", "Work", [studio.id, site.id], { color: "teal" });
const writing = profile("writing", "Writing", [docs.id, scratch.id], { color: "pink", position: 1 });
const empty = profile("empty", "Empty", [], { position: 2 });
const profiles = [work, writing, empty];

function mount(options: {
  profiles?: ProjectProfile[];
  projects?: Project[];
  chats?: ConversationShell[];
  swipe?: boolean;
  profileActions?: ReturnType<typeof profileActionSpies>;
} = {}) {
  return renderSidebar(options.chats ?? chats, vi.fn(), [], {
    projects: options.projects ?? projects,
    projectProfiles: options.profiles ?? profiles,
    profileActions: options.profileActions ?? profileActionSpies(),
    platform: options.swipe ? "darwin" : "linux",
  });
}

const row = (): HTMLElement => screen.getByRole("toolbar", { name: "Profiles" });
const chip = (name: string): HTMLElement => within(row()).getByRole("button", { name });
const active = (): string | null => within(row()).getByRole("button", { pressed: true }).getAttribute("aria-label");
const titles = (): string[] => [...document.querySelectorAll(".project-list .activity-thread-title")].map((title) => title.textContent ?? "");

let clock = 5_000;

function swipe(deltas: readonly number[]): void {
  clock += 1_000;
  let time = clock;
  for (const deltaX of deltas) {
    time += 16;
    const event = new WheelEvent("wheel", { bubbles: true, deltaX, deltaY: 0 });
    Object.defineProperty(event, "timeStamp", { value: time });
    act(() => { document.querySelector(".project-list")!.dispatchEvent(event); });
  }
  clock = time;
}

beforeAll(async () => { await loadThreadActions(); });

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.removeItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY);
});

describe("profiles in the sidebar", () => {
  it("puts the chip row in the footer, above the destinations, once a project exists", () => {
    mount();
    const footer = document.querySelector(".sidebar-footer")!;
    expect(footer.firstElementChild).toBe(row());
    expect(within(row()).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
      .toEqual(["All projects", "Work", "Writing", "Empty", "New profile"]);
    expect(active()).toBe("All projects");
    expect(row().compareDocumentPosition(within(footer as HTMLElement).getByRole("button", { name: "Settings" })))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("offers the row with no profiles yet and hides it without a project", () => {
    const view = mount({ profiles: [], projects: [studio] });
    expect(within(row()).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
      .toEqual(["All projects", "New profile"]);
    view.unmount();
    mount({ profiles: [], projects: [scratch], chats: [] });
    expect(screen.queryByRole("toolbar", { name: "Profiles" })).toBeNull();
    expect(document.querySelector(".profile-label-pill")).toBeNull();
  });

  it("lists only the active profile's chats and scopes the section counts", () => {
    mount();
    expect(titles()).toEqual(["Studio review", "Site launch", "Docs outline", "Loose idea"]);
    expect(screen.getByRole("button", { name: "Settled 3" })).toBeVisible();

    fireEvent.click(chip("Work"));
    expect(active()).toBe("Work");
    expect(titles()).toEqual(["Studio review", "Site launch"]);
    expect(screen.getByRole("button", { name: "Settled 3" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: /^No project/u })).toBeNull();

    fireEvent.click(chip("Writing"));
    expect(titles()).toEqual(["Docs outline", "Loose idea"]);
    expect(screen.queryByRole("button", { name: /^Settled/u })).toBeNull();
    expect(screen.getByRole("heading", { name: "Idle 2" })).toBeVisible();

    fireEvent.click(chip("All projects"));
    expect(titles()).toEqual(["Studio review", "Site launch", "Docs outline", "Loose idea"]);
  });

  it("recounts a section when the profile's projects change", () => {
    const view = mount();
    fireEvent.click(chip("Work"));
    view.rerenderSnapshot({
      ...snapshot(chats, [], projects),
      projectProfiles: [{ ...work, projectIds: [studio.id] }, writing, empty],
    });
    expect(titles()).toEqual(["Studio review"]);
    expect(screen.getByRole("button", { name: "Settled 1" })).toBeVisible();
  });

  it("keeps the profiles in reach and names the empty profile before any project is added", () => {
    mount({ projects: [], chats: [], profiles: [{ ...empty, projectIds: [] }] });
    fireEvent.click(chip("Empty"));
    expect(document.querySelector(".sidebar-empty")).toHaveTextContent(/^No projects in Empty$/u);
    fireEvent.click(chip("All projects"));
    expect(document.querySelector(".sidebar-empty")).toHaveTextContent(/^No projects yet/u);
  });

  it("offers an empty profile its projects and explains a profile with no work", async () => {
    mount({ chats: chats.filter(({ projectId }) => projectId === studio.id) });
    fireEvent.click(chip("Empty"));
    const emptyState = document.querySelector(".sidebar-empty")!;
    expect(emptyState).toHaveTextContent(/^No projects in Empty/u);
    fireEvent.click(within(emptyState as HTMLElement).getByRole("button", { name: "Choose projects" }));
    expect(await screen.findByRole("dialog", { name: /Empty/u })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Choose projects" })).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Choose projects" })).toBeVisible();
    fireEvent.click(chip("Writing"));
    expect(emptyState.isConnected ? emptyState : document.querySelector(".sidebar-empty")).toHaveTextContent(/^No work in Writing$/u);
    expect(screen.queryByRole("button", { name: "Choose projects" })).toBeNull();
    fireEvent.change(searchField(), { target: { value: "zzz" } });
    expect(screen.getByText("No matching work")).toBeInTheDocument();
  });

  it("names the profile in a pill and a polite announcement on each switch", () => {
    vi.useFakeTimers();
    mount();
    expect(document.querySelector(".profile-label-pill")).toBeNull();
    fireEvent.click(chip("Writing"));
    const pill = document.querySelector<HTMLElement>(".sidebar > .profile-label-pill")!;
    expect(pill).toHaveTextContent("Writing");
    expect(within(row()).getByRole("status")).toHaveTextContent("Showing Writing");
    act(() => { vi.advanceTimersByTime(750); });
    expect(document.querySelector(".profile-label-pill")).toBeNull();
  });

  it("returns the list to the top on every switch", () => {
    mount();
    const list = document.querySelector<HTMLElement>(".project-list")!;
    list.scrollTop = 240;
    fireEvent.click(chip("Work"));
    expect(list.scrollTop).toBe(0);
  });

  it("shows all projects when a chat outside the profile is opened", () => {
    const view = mount();
    fireEvent.click(chip("Writing"));
    view.rerenderSnapshot({
      ...snapshot(chats, [], projects),
      projectProfiles: profiles,
      activeConversationId: "site-open",
      activeProjectId: site.id,
    });
    expect(active()).toBe("All projects");
    expect(titles()).toContain("Site launch");
  });

  it("shows a project chosen from the filter as a temporary chip", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    fireEvent.click(screen.getByRole("option", { name: "Website" }));
    expect(active()).toBe("Website");
    expect(titles()).toEqual(["Site launch", "Loose idea"]);
    fireEvent.click(chip("Work"));
    expect(within(row()).queryByRole("button", { name: "Website" })).toBeNull();
    expect(screen.getByRole("button", { name: "Filter work by project" })).toHaveAccessibleDescription("Showing all projects");
  });

  it("lists only a group's members inside the profile and says how many of the group that is", () => {
    const launch = { id: "group-launch", name: "Launch" };
    mount({ chats: [
      conversation("studio-plan", "Studio plan", now, { group: { ...launch, order: 0 } }),
      conversation("studio-build", "Studio build", earlier(1), { group: { ...launch, order: 1 } }),
      conversation("docs-notes", "Docs notes", earlier(2), { projectId: docs.id, group: { ...launch, order: 2 } }),
    ] });
    const heading = (count: string): HTMLElement => screen.getByRole("button", { name: new RegExp(`^Launch, group of ${count}`, "u") });
    expect(heading("3 chats").querySelector(".work-group-count")).toHaveTextContent(/^3$/u);
    fireEvent.click(chip("Work"));
    expect(heading("3 chats, 2 listed here").querySelector(".work-group-count")).toHaveTextContent(/^2 of 3$/u);
    expect(titles()).toEqual(["Studio plan", "Studio build"]);
    fireEvent.click(chip("Writing"));
    expect(heading("3 chats, 1 listed here").querySelector(".work-group-count")).toHaveTextContent(/^1 of 3$/u);
    expect(titles()).toEqual(["Docs notes"]);
  });

  it("opens a profile requested from outside in view, whatever the list is showing", async () => {
    const profileActions = profileActionSpies();
    const view = mount({ profileActions });
    fireEvent.click(chip("Writing"));
    fireEvent.change(searchField(), { target: { value: "nothing like it" } });

    act(() => requestInSidebar({ kind: "new-profile" }));
    const [id, draft] = vi.mocked(profileActions.create).mock.calls[0]!;
    view.rerenderSnapshot({
      ...snapshot(chats, [], projects),
      projectProfiles: [...profiles, profile(id, draft.name, [], { position: 3 })],
    });

    expect(active()).toBe(draft.name);
    expect(await screen.findByRole("dialog", { name: new RegExp(draft.name, "u") })).toBeVisible();
  });

  it("closes an open row menu when the profile changes", () => {
    mount();
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Studio review,/u }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.click(chip("Work"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("switches once per two-finger swipe, wraps at the ends, and only where swiping is on", () => {
    const view = mount({ swipe: true });
    swipe([30, 40, 50, 30, 12, 4, 1]);
    expect(active()).toBe("Work");
    swipe([-30, -40]);
    expect(active()).toBe("All projects");
    swipe([-30, -40]);
    expect(active()).toBe("Empty");
    swipe([35, 35]);
    expect(active()).toBe("All projects");
    view.unmount();
    mount();
    swipe([30, 40, 50]);
    expect(active()).toBe("All projects");
  });

  it("leaves the list still on a sideways swipe when there is no profile to switch to", async () => {
    const list = (): HTMLElement => document.querySelector<HTMLElement>(".activity-thread-stream")!;
    const sidebar = (): HTMLElement => document.querySelector<HTMLElement>("aside.sidebar")!;
    const view = mount({ swipe: true });
    await act(async () => { await vi.dynamicImportSettled(); });
    swipe([20]);
    expect(sidebar()).toHaveAttribute("data-profile-swiping");
    view.unmount();
    mount({ swipe: true, profiles: [] });
    swipe([20]);
    expect(sidebar()).not.toHaveAttribute("data-profile-swiping");
    expect(list().style.transform).toBe("");
    swipe([30, 40, 50]);
    expect(active()).toBe("All projects");
  });

  it("leaves archived chats outside the profile out of the search and counts settled ones", () => {
    mount({ chats: [
      conversation("docs-open", "Docs outline", now, { projectId: docs.id }),
      conversation("site-archived", "Site launch", now, { projectId: site.id, archivedAt: settledAt }),
      conversation("site-done", "Site audit", now, { projectId: site.id, settledAt }),
    ] });
    fireEvent.click(chip("Writing"));
    const searchAll = (): HTMLElement | null => screen.queryByRole("button", { name: "Search all projects" });
    fireEvent.change(searchField(), { target: { value: "launch" } });
    expect(searchAll()).toBeNull();
    fireEvent.change(searchField(), { target: { value: "audit" } });
    expect(searchAll()).toBeVisible();
  });

  it("says when a search in a profile has matches outside it and searches all projects from there", () => {
    mount();
    fireEvent.click(chip("Writing"));
    const search = searchField();
    const searchAll = (): HTMLElement | null => screen.queryByRole("button", { name: "Search all projects" });
    expect(searchAll()).toBeNull();

    fireEvent.change(search, { target: { value: "outline" } });
    expect(titles()).toEqual(["Docs outline"]);
    expect(searchAll()).toBeNull();

    fireEvent.change(search, { target: { value: "l" } });
    expect(titles()).toEqual(["Docs outline", "Loose idea"]);
    const more = screen.getByText("More matches outside Writing");
    expect(more).toBeVisible();
    expect(screen.getByRole("list", { name: "Work" })).toContainElement(more);
    expect(screen.getAllByRole("listitem").at(-1)!.compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    fireEvent.change(search, { target: { value: "launch" } });
    expect(titles()).toEqual([]);
    expect(screen.getByText("Matches only outside Writing")).toBeVisible();
    expect(screen.queryByText("No matching work")).toBeNull();
    searchAll()!.focus();
    fireEvent.click(searchAll()!);
    expect(active()).toBe("All projects");
    expect(titles()).toEqual(["Site launch"]);
    expect(search).toHaveValue("launch");
    expect(search).toHaveFocus();
    expect(searchAll()).toBeNull();
  });
});
