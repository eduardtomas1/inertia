import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { SidebarGroupActions } from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import { setWorkingShelfEnabled } from "../../src/renderer/src/components/sidebar/sidebarPreferences";
import { currentChatDrag } from "../../src/renderer/src/utils/chatDrag";
import type { ConversationShell, Project } from "../../src/shared/contracts";
import type { ProjectProfile } from "../../src/shared/project-profiles";
import {
  conversation,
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
  groupActions?: SidebarGroupActions;
} = {}) {
  return renderSidebar(options.chats ?? chats, vi.fn(), [], {
    projects: options.projects ?? projects,
    projectProfiles: options.profiles ?? profiles,
    profileActions: profileActionSpies(),
    platform: options.swipe ? "darwin" : "linux",
    groupActions: options.groupActions,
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
  setWorkingShelfEnabled(true);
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
    expect(screen.getByRole("heading", { name: "No project 1" })).toBeVisible();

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

  it("explains an empty profile and a profile with no work", () => {
    mount({ chats: chats.filter(({ projectId }) => projectId === studio.id) });
    fireEvent.click(chip("Empty"));
    const emptyState = document.querySelector(".sidebar-empty")!;
    expect(emptyState).toHaveTextContent(/^Double-click Empty below to choose its projects$/u);
    expect(emptyState.children).toHaveLength(1);
    fireEvent.click(chip("Writing"));
    expect(emptyState.isConnected ? emptyState : document.querySelector(".sidebar-empty")).toHaveTextContent(/^No work in Writing$/u);
    expect(screen.queryByText(/^Double-click/u)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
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

  it("lists only a group's members inside the profile and counts what is listed", () => {
    const launch = { id: "group-launch", name: "Launch" };
    mount({ chats: [
      conversation("studio-plan", "Studio plan", now, { group: { ...launch, order: 0 } }),
      conversation("studio-build", "Studio build", earlier(1), { group: { ...launch, order: 1 } }),
      conversation("docs-notes", "Docs notes", earlier(2), { projectId: docs.id, group: { ...launch, order: 2 } }),
    ] });
    const heading = (count: string): HTMLElement => screen.getByRole("button", { name: new RegExp(`^Launch, group of ${count}`, "u") });
    expect(heading("3 chats").querySelector(".work-group-count")).toHaveTextContent(/^3$/u);
    fireEvent.click(chip("Work"));
    expect(heading("2 chats").querySelector(".work-group-count")).toHaveTextContent(/^2$/u);
    expect(titles()).toEqual(["Studio plan", "Studio build"]);
    fireEvent.click(chip("Writing"));
    expect(heading("1 chat").querySelector(".work-group-count")).toHaveTextContent(/^1$/u);
    expect(titles()).toEqual(["Docs notes"]);
  });

  it("closes an open row menu when the profile changes", () => {
    mount();
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Studio review,/u }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.click(chip("Work"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  describe("while a chat is being dragged", () => {
    const launch = { id: "group-launch", name: "Launch" };
    const grouped = [
      conversation("studio-plan", "Studio plan", now, { group: { ...launch, order: 0 } }),
      conversation("studio-build", "Studio build", earlier(1), { group: { ...launch, order: 1 } }),
      conversation("studio-loose", "Studio loose", earlier(2)),
    ];
    const chatRow = (title: string): HTMLElement => screen.getByRole("button", { name: new RegExp(`^${title},`, "u") });

    function mountDragList() {
      const groupActions = {
        set: vi.fn<SidebarGroupActions["set"]>(() => Promise.resolve()),
        rename: vi.fn<SidebarGroupActions["rename"]>(),
        dissolve: vi.fn<SidebarGroupActions["dissolve"]>(),
        createChat: vi.fn<SidebarGroupActions["createChat"]>(),
      };
      mount({ chats: grouped, groupActions });
      vi.spyOn(document.querySelector<HTMLElement>(".project-list")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 600));
      return groupActions;
    }

    function drag(title: string): void {
      fireEvent.pointerDown(chatRow(title), { button: 0, buttons: 1, pointerId: 1, clientX: 60, clientY: 170 });
      fireEvent.pointerMove(document, { pointerId: 1, buttons: 1, clientX: 60, clientY: 100 });
    }

    function release(): void {
      fireEvent.pointerUp(document, { pointerId: 1, buttons: 0, clientX: 60, clientY: 100 });
    }

    afterEach(async () => {
      release();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    it("puts the chat back when the profile changes, and a later release moves nothing", async () => {
      const groupActions = mountDragList();
      drag("Studio loose");
      expect(currentChatDrag()).toMatchObject({ conversationId: "studio-loose", inList: true });
      expect(document.querySelector(".work-drag-lift")).not.toBeNull();
      expect(document.documentElement).toHaveAttribute("data-chat-drag", "active");

      fireEvent.click(chip("Work"));
      expect(active()).toBe("Work");
      expect(currentChatDrag()).toBeNull();
      expect(document.documentElement).not.toHaveAttribute("data-chat-drag");
      release();
      await waitFor(() => expect(document.querySelector(".work-drag-lift")).toBeNull());
      expect(document.querySelector("[data-work-drag-gap]")).toBeNull();
      expect(titles()).toEqual(["Studio plan", "Studio build", "Studio loose"]);
      expect(groupActions.set).not.toHaveBeenCalled();
    });

    it("leaves a chat in the list until the incoming profile has settled", () => {
      mountDragList();
      const stream = document.querySelector<HTMLElement>(".activity-thread-stream")!;
      stream.dataset.profileMotion = "";
      drag("Studio loose");
      expect(currentChatDrag()?.inList ?? false).toBe(false);
      expect(document.querySelector(".work-drag-lift")).toBeNull();
      expect(document.querySelector("[data-work-drag-gap]")).toBeNull();
      release();

      delete stream.dataset.profileMotion;
      drag("Studio loose");
      expect(currentChatDrag()).toMatchObject({ conversationId: "studio-loose", inList: true });
      expect(document.querySelector(".work-drag-lift")).not.toBeNull();
    });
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
});
