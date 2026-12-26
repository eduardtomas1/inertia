import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "../../src/renderer/src/components/CommandPalette";
import {
  SidebarGroupActionsContext,
  SidebarGroupConversationsContext,
  type SidebarGroupActions,
  type SidebarGroupEvent,
} from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import {
  GROUP_TOGGLES_STORAGE_KEY,
  toggleSidebarGroup,
} from "../../src/renderer/src/components/sidebar/sidebarGroupToggles";
import { loadGroupActions, loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import {
  WORK_GROUP_HEIGHT,
  WORK_ROW_HEIGHT,
  WORK_SECTION_HEIGHT,
} from "../../src/renderer/src/hooks/useSidebarWorkIndex";
import { currentChatDrag } from "../../src/renderer/src/utils/chatDrag";
import { nativePreviewSuspended } from "../../src/renderer/src/utils/nativePreviewOverlay";
import { requestInSidebar, SIDEBAR_REQUEST_LIFETIME_MS } from "../../src/renderer/src/utils/sidebarRequests";
import type { ConversationShell, Project } from "../../src/shared/contracts";
import {
  conversation,
  searchField,
  project,
  renderSidebar,
  SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
  snapshot,
} from "./sidebar-work-fixtures";
import { link as watcherLink } from "./watcher-fixtures";
import { profile, profileActionSpies } from "./work-scope-fixtures";

const LAUNCH = { id: "group-launch", name: "Launch" };
const AUTH = { id: "group-auth", name: "Auth" };
const NOW = new Date();

function chat(id: string, title: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return conversation(id, title, NOW, overrides);
}

function member(
  id: string,
  title: string,
  order: number,
  group = LAUNCH,
  overrides: Partial<ConversationShell> = {},
): ConversationShell {
  return chat(id, title, { group: { ...group, order }, ...overrides });
}

type GroupActionMocks = { [Key in keyof SidebarGroupActions]: ReturnType<typeof vi.fn<SidebarGroupActions[Key]>> };

function groupActions(): GroupActionMocks & { emit: (event: SidebarGroupEvent) => void } {
  const listeners = new Set<(event: SidebarGroupEvent) => void>();
  return {
    set: vi.fn<SidebarGroupActions["set"]>(() => Promise.resolve()),
    start: vi.fn<SidebarGroupActions["start"]>(),
    starting: vi.fn<SidebarGroupActions["starting"]>(),
    rename: vi.fn<SidebarGroupActions["rename"]>(),
    createChat: vi.fn<SidebarGroupActions["createChat"]>(),
    move: vi.fn<SidebarGroupActions["move"]>(),
    chats: vi.fn<SidebarGroupActions["chats"]>(() => ({ conversations: [], runs: [] })),
    send: vi.fn<SidebarGroupActions["send"]>(() => Promise.resolve({ type: "request.ok", requestId: "request" })),
    offerUndo: vi.fn<SidebarGroupActions["offerUndo"]>(),
    subscribe: vi.fn<SidebarGroupActions["subscribe"]>((listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    emit: (event) => act(() => {
      for (const listener of listeners) listener(event);
    }),
  };
}

function renderGroups(conversations: ConversationShell[], projects?: Project[]) {
  const actions = groupActions();
  actions.chats.mockReturnValue({ conversations, runs: [] });
  const view = renderSidebar(conversations, undefined, [], { groupActions: actions, projects });
  return { actions, ...view };
}

function setCalls(actions: ReturnType<typeof groupActions>): unknown[][] {
  return actions.set.mock.calls.map(([target, group, placement]) => [target.id, group, placement]);
}

function listOrder(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".project-list [data-work-focus-id], .project-list [data-work-drag-gap]")]
    .map((node) => node.dataset.workFocusId ?? "gap");
}

function heading(name: string, count: number): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${name}, group of ${count} chats?`, "u") });
}

function partHeading(name: string, listed: number, total: number): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${name}, group of ${total} chats, ${listed} listed here`, "u") });
}

function row(title: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${title},`, "u") });
}

function groupMenu(name: string): HTMLElement {
  return screen.getByRole("menu", { name: `Group actions for ${name}` });
}

beforeAll(async () => {
  await Promise.all([loadThreadActions(), loadGroupActions()]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  const toggled: unknown = JSON.parse(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY) ?? "[]");
  if (Array.isArray(toggled)) toggled.forEach((key) => toggleSidebarGroup(String(key)));
  window.localStorage.removeItem(GROUP_TOGGLES_STORAGE_KEY);
  window.localStorage.removeItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY);
});

describe("sidebar chat groups", () => {
  it("lists a group under its heading, before the chats outside it", () => {
    renderGroups([
      chat("loose", "Loose chat"),
      member("second", "Write the announcement", 2),
      member("first", "Plan the launch", 1),
    ]);

    const launch = heading("Launch", 2);
    expect(launch).toHaveAttribute("aria-expanded", "true");
    expect(launch.querySelector(".work-group-count")).toHaveTextContent(/^2$/u);
    expect(listOrder().filter((id) => !id.startsWith("section:"))).toEqual([
      "group:group-launch",
      "thread:first",
      "thread:second",
      "thread:loose",
    ]);
    expect(row("Plan the launch")).toHaveAccessibleName(/, Group Launch(?:,|$)/u);
    expect(row("Plan the launch").closest(".work-group-member")).not.toHaveClass("is-last");
    expect(row("Write the announcement").closest(".work-group-member")).toHaveClass("is-last");
    expect(row("Loose chat").closest(".work-group-member")).toBeNull();
  });

  it("names the project on every member row and adds the branch or provider only when they differ", () => {
    const docs: Project = { ...project, id: "project-docs", name: "Docs", path: "/workspace/docs" };
    renderGroups([
      member("first", "Plan the launch", 1, LAUNCH, { branch: "launch/plan" }),
      member("second", "Write the announcement", 2, LAUNCH, { branch: "launch/copy" }),
      member("third", "Rotate the keys", 1, AUTH),
      member("fourth", "Update the guide", 2, AUTH, { projectId: docs.id, providerId: "claude" }),
      member("fifth", "Tidy the board", 1, { id: "group-board", name: "Board" }),
      member("sixth", "Archive the notes", 2, { id: "group-board", name: "Board" }),
    ], [project, docs]);

    const branched = row("Plan the launch");
    expect(branched.querySelector(".activity-thread-branch")).toHaveTextContent(/^launch\/plan$/u);
    expect(branched.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Studio$/u);
    expect(branched.querySelector(".activity-thread-provider")).toBeNull();

    const mixed = row("Update the guide");
    expect(mixed.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Docs$/u);
    expect(mixed.querySelector(".activity-thread-provider")).not.toBeNull();
    expect(mixed.querySelector(".activity-thread-branch")).toBeNull();
    expect(row("Rotate the keys").querySelector(".activity-thread-context-text")).toHaveTextContent(/^Studio$/u);

    const alike = row("Tidy the board");
    expect(alike.querySelector(".activity-thread-context")).toHaveTextContent(/Studio$/u);
    expect(alike.querySelector(".activity-thread-branch, .activity-thread-provider")).toBeNull();
    expect(alike).toHaveAccessibleName(/, Studio,/u);
  });

  it("remembers a collapsed group and keeps the open chat visible inside it", () => {
    const view = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      chat("loose", "Loose chat"),
    ]);

    fireEvent.click(heading("Launch", 2));

    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "false");
    expect(JSON.parse(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY)!)).toEqual(["group-launch"]);
    expect(row("Plan the launch")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Write the announcement,/u })).toBeNull();

    view.rerenderSnapshot({
      ...snapshot([
        member("first", "Plan the launch", 1),
        member("second", "Write the announcement", 2),
        chat("loose", "Loose chat"),
      ]),
      activeConversationId: "loose",
    });

    expect(screen.queryByRole("button", { name: /^Plan the launch,/u })).toBeNull();

    fireEvent.click(heading("Launch", 2));

    expect(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY)).toBe("[]");
    expect(row("Write the announcement")).toBeVisible();
  });

  it("marks a collapsed group with its most urgent chat", () => {
    renderGroups([
      chat("loose", "Loose chat"),
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2, LAUNCH, {
        status: "needs-input",
        attentionKind: "approval",
        pendingApproval: true,
      }),
    ]);

    expect(heading("Launch", 2).querySelector(".work-group-cue")).toBeNull();

    fireEvent.click(heading("Launch", 2));

    const collapsed = screen.getByRole("button", { name: "Launch, group of 2 chats, a chat needs approval" });
    expect(collapsed.querySelector(".work-group-cue")).toHaveAttribute("data-status", "approval");
  });

  it("keeps settled members under a heading that starts collapsed in Settled", () => {
    const settledAt = NOW.toISOString();
    renderGroups([
      member("open", "Plan the launch", 1),
      member("done-a", "Draft the page", 2, LAUNCH, { settledAt }),
      member("done-b", "Check the links", 3, LAUNCH, { settledAt }),
    ]);

    expect(partHeading("Launch", 1, 3).closest("[data-work-section]")).toHaveAttribute("data-work-section", "idle");

    fireEvent.click(screen.getByRole("button", { name: "Settled 2" }));

    const settled = partHeading("Launch", 2, 3);
    expect(settled.closest("[data-work-section]")).toHaveAttribute("data-work-section", "done");
    expect(settled).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Draft the page,/u })).toBeNull();

    fireEvent.click(settled);

    expect(row("Draft the page")).toBeVisible();
    expect(JSON.parse(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY)!)).toEqual(["done:group-launch"]);
  });

  it("finds chats by their group name and opens the group while searching", () => {
    renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      chat("loose", "Loose chat"),
    ]);
    fireEvent.click(heading("Launch", 2));

    fireEvent.change(searchField(), { target: { value: "launch" } });

    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "true");
    expect(row("Write the announcement")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Loose chat,/u })).toBeNull();
  });

  it("folds a group for the current search only and saves nothing", () => {
    renderGroups([
      chat("loose", "Loose chat"),
      member("first", "Plan the launch", 1),
      member("second", "Plan the talk", 2),
    ]);
    const search = searchField();
    fireEvent.change(search, { target: { value: "plan" } });

    fireEvent.click(heading("Launch", 2));

    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Plan the talk,/u })).toBeNull();
    expect(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY)).toBeNull();
    fireEvent.click(heading("Launch", 2));
    expect(row("Plan the talk")).toBeVisible();

    fireEvent.click(heading("Launch", 2));
    fireEvent.change(search, { target: { value: "talk" } });
    expect(row("Plan the talk")).toBeVisible();

    fireEvent.change(search, { target: { value: "" } });
    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "true");
    expect(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY)).toBeNull();
  });

  it("opens a group again when the same search is typed a second time", () => {
    renderGroups([member("first", "Plan the launch", 1), member("second", "Plan the talk", 2)]);
    const search = searchField();
    fireEvent.change(search, { target: { value: "plan" } });
    fireEvent.click(heading("Launch", 2));
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.change(search, { target: { value: "plan" } });
    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "true");
  });

  it("starts with open groups when a profile's search widens to all projects, and folding there ends with it", () => {
    const elsewhere: Project = { ...project, id: "project-docs", name: "Docs", path: "/workspace/docs" };
    const chats = [
      member("first", "Plan the launch", 1),
      member("second", "Plan the talk", 2, LAUNCH, { projectId: elsewhere.id }),
    ];
    renderSidebar(chats, undefined, [], {
      groupActions: groupActions(),
      projects: [project, elsewhere],
      projectProfiles: [profile("profile-home", "Home", [project.id])],
    });
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: "Home" }));
    const search = searchField();
    fireEvent.change(search, { target: { value: "plan" } });
    fireEvent.click(partHeading("Launch", 1, 2));
    expect(partHeading("Launch", 1, 2)).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "Search all projects" }));
    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "true");
    expect(row("Plan the talk")).toBeVisible();

    fireEvent.click(heading("Launch", 2));
    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "false");
    fireEvent.change(search, { target: { value: "" } });
    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "true");
    expect(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY)).toBeNull();
  });

  it("counts under Needs you only the chats that need you, as the profile's summary does", () => {
    renderSidebar([
      chat("loose", "Loose chat"),
      member("failed", "Plan the launch", 1, LAUNCH, { status: "failed" }),
      member("idle", "Write the announcement", 2),
      member("busy", "Draft the page", 3, LAUNCH, { status: "running" }),
      chat("unread", "Check the links", { markedUnreadAt: NOW.toISOString() }),
    ], undefined, [], { projectProfiles: [profile("profile-home", "Home", [project.id])] });

    expect(screen.getByRole("heading", { name: "Needs you 2" })).toBeVisible();
    expect(document.querySelectorAll(".work-group-member")).toHaveLength(3);
    expect(within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: "Home" }))
      .toHaveAccessibleDescription(/^Home · 1 failed · 1 finished · 1 working/u);
  });

  it("counts a chat once when the watcher listed under it needs you too, in the list and in the profile's summary", () => {
    const chats = [
      chat("loose", "Loose chat"),
      chat("failed", "Plan the launch", { status: "failed" }),
      chat("watcher", "Watcher", { status: "failed" }),
    ];
    const view = renderSidebar(chats, undefined, [], { projectProfiles: [profile("profile-home", "Home", [project.id])] });
    view.rerenderSnapshot({
      ...snapshot(chats),
      projectProfiles: [profile("profile-home", "Home", [project.id])],
      watchers: [watcherLink({ watcherConversationId: "watcher", watchedConversationId: "loose" })],
    });

    expect(screen.getByRole("heading", { name: "Needs you 2" })).toBeVisible();
    expect(within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: "Home" }))
      .toHaveAccessibleDescription(/^Home · 2 failed/u);
  });

  it.each([
    { state: "is idle", overrides: {} },
    { state: "failed", overrides: { status: "failed" as const } },
    { state: "is working", overrides: { status: "running" as const } },
  ])("counts one chat that needs you when its watcher asks for approval and it $state itself", ({ overrides }) => {
    const chats = [
      chat("watched", "Plan the launch", overrides),
      chat("watcher", "Watcher", { status: "needs-input", attentionKind: "approval", pendingApproval: true }),
    ];
    const projectProfiles = [profile("profile-home", "Home", [project.id])];
    const view = renderSidebar(chats, undefined, [], { projectProfiles });
    view.rerenderSnapshot({
      ...snapshot(chats),
      projectProfiles,
      watchers: [watcherLink({ watcherConversationId: "watcher", watchedConversationId: "watched" })],
    });

    expect(screen.getByRole("heading", { name: "Needs you 1" })).toBeVisible();
    const home = within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: "Home" });
    expect(home).toHaveAccessibleDescription(/^Home · 1 needs you(?! ·)/u);
    expect(home).toHaveAttribute("data-profile-signal", "approval");
  });

  it("lists only the chosen project's chats and says how many of the group that is", () => {
    const other: Project = {
      ...project,
      id: "project-docs",
      name: "Docs",
      path: "/workspace/docs",
      normalizedPath: "/workspace/docs",
      repositoryIdentity: null,
      repositoryRoot: null,
      repositoryRelativePath: ".",
    };
    renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2, LAUNCH, { projectId: other.id }),
    ], [project, other]);

    expect(row("Plan the launch").querySelector(".activity-thread-context-text")).toHaveTextContent(project.name);
    expect(row("Write the announcement").querySelector(".activity-thread-context-text")).toHaveTextContent("Docs");

    fireEvent.click(screen.getByRole("button", { name: "Filter work by project" }));
    fireEvent.click(screen.getByRole("option", { name: /Docs/u }));

    expect(within(partHeading("Launch", 1, 2)).getByText("1 of 2")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Plan the launch,/u })).toBeNull();
    expect(row("Write the announcement")).toBeVisible();
  });

  it("pages a group in Idle as one entry, so Show more never lists part of it", () => {
    const pinned = Array.from({ length: 10 }, (_, index) => chat(`pinned-${index}`, `Pinned ${index}`, {
      pinnedAt: NOW.toISOString(),
    }));
    renderGroups([
      ...pinned,
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      member("third", "Draft the page", 3),
    ]);

    expect(screen.getByRole("heading", { name: "Idle 13" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Launch, group of/u })).toBeNull();
    expect(document.querySelectorAll(".work-group-member")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Show more 3 older" }));

    expect(within(heading("Launch", 3)).getByText("3")).toBeVisible();
    expect(document.querySelectorAll(".work-group-member")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /^Show more/u })).toBeNull();
  });

  it("walks the heading and its members with the arrow keys", () => {
    renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      chat("loose", "Loose chat"),
    ]);

    const launch = heading("Launch", 2);
    launch.focus();
    fireEvent.keyDown(launch, { key: "ArrowDown" });
    expect(row("Plan the launch")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(row("Write the announcement")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(row("Loose chat")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(launch).toHaveFocus();
  });
});

describe("sidebar group actions", () => {
  it("opens from the keyboard, lists the group actions and returns focus on Escape", () => {
    vi.useFakeTimers();
    renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
    ]);
    const launch = heading("Launch", 2);
    const trigger = screen.getByRole("button", { name: "Group actions for Launch" });

    launch.focus();
    fireEvent.keyDown(launch, { key: "F10", shiftKey: true });

    const menu = groupMenu("Launch");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "New chat in group",
      "Pin group",
      "Settle group",
      "Snooze group",
      "Rename group",
      "Ungroup chats",
    ]);
    expect(within(menu).getByRole("menuitem", { name: "New chat in group" })).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(50); });

    expect(screen.queryByRole("menu", { name: "Group actions for Launch" })).toBeNull();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("offers to unpin a fully pinned group and only to reopen a settled one", () => {
    const stamp = NOW.toISOString();
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1, LAUNCH, { pinnedAt: stamp }),
      member("done", "Draft the page", 1, AUTH, { settledAt: stamp }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Unpin group" }));

    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Group actions for Auth" }));
    expect(within(groupMenu("Auth")).queryByRole("menuitem", { name: "Settle group" })).toBeNull();
    fireEvent.click(within(groupMenu("Auth")).getByRole("menuitem", { name: "Reopen group" }));

    expect(actions.send.mock.calls.map(([command]) => command)).toEqual([
      { type: "conversation.update", payload: { conversationId: "first", pinned: false } },
      { type: "conversation.unsettle", payload: { conversationId: "done" } },
    ]);
  });

  it("counts every chat in the group that is not archived and says when some are not listed", () => {
    const stamp = NOW.toISOString();
    renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      member("done", "Draft the page", 3, LAUNCH, { settledAt: stamp }),
      member("stored", "Old notes", 4, LAUNCH, { archivedAt: stamp }),
    ]);

    expect(within(partHeading("Launch", 2, 3)).getByText("2 of 3")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    const menu = groupMenu("Launch");
    expect(menu).toHaveAccessibleDescription("These apply to all 3 chats in the group. 1 is not listed here.");
    expect(within(menu).getByRole("menuitem", { name: "Reopen group" })).toBeEnabled();
  });

  it("starts a chat in the group from its heading", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
    ]);

    fireEvent.contextMenu(heading("Launch", 2), { clientX: 40, clientY: 60 });
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "New chat in group" }));
    expect(actions.createChat).toHaveBeenCalledExactlyOnceWith(project, expect.objectContaining(LAUNCH));
  });

  it("starts a chat in a group whose chats have no project", () => {
    const scratch: Project = { ...project, id: "project-scratch", name: "Scratch", workspaceKind: "scratch" };
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1, LAUNCH, { projectId: scratch.id }),
      member("second", "Write the announcement", 2, LAUNCH, { projectId: scratch.id }),
    ], [project, scratch]);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "New chat in group" }));

    expect(actions.createChat).toHaveBeenCalledExactlyOnceWith(scratch, expect.objectContaining(LAUNCH));
  });

  it("names the chats without a project when the group spans projects", () => {
    const scratch: Project = { ...project, id: "project-scratch", name: "Scratch", workspaceKind: "scratch" };
    renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2, LAUNCH, { projectId: scratch.id }),
    ], [project, scratch]);

    fireEvent.click(screen.getAllByRole("button", { name: "Group actions for Launch" })[0]!);
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "New chat in group" }));

    expect(within(screen.getByRole("menu", { name: "New chat in group" })).getAllByRole("menuitem")
      .map((item) => item.textContent)).toEqual(["Studio", "Chat folder"]);
  });

  it("suspends native browser views while the group menu is open", () => {
    vi.useFakeTimers();
    renderGroups([member("first", "Plan the launch", 1), member("second", "Write the announcement", 2)]);
    expect(nativePreviewSuspended()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    expect(nativePreviewSuspended()).toBe(true);

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(50); });
    expect(nativePreviewSuspended()).toBe(false);
  });

  it("renames in place, saves on Enter and returns focus to the heading", async () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Rename group" }));

    const input = screen.getByRole("textbox", { name: "Rename group Launch" });
    expect(input).toHaveFocus();
    expect(input).toHaveValue("Launch");
    fireEvent.change(input, { target: { value: "  Spring   launch " } });
    fireEvent.submit(input.closest("form")!);

    expect(actions.rename).toHaveBeenCalledExactlyOnceWith(LAUNCH, "Spring launch");
    await waitFor(() => expect(heading("Launch", 2)).toHaveFocus());
  });

  it("leaves the name alone when the rename is cancelled or unchanged", async () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
    ]);
    const rename = (): HTMLElement => {
      fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
      fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Rename group" }));
      return screen.getByRole("textbox", { name: "Rename group Launch" });
    };

    const cancelled = rename();
    fireEvent.change(cancelled, { target: { value: "Something else" } });
    fireEvent.keyDown(cancelled, { key: "Escape" });
    await waitFor(() => expect(heading("Launch", 2)).toHaveFocus());

    const unchanged = rename();
    fireEvent.submit(unchanged.closest("form")!);
    await waitFor(() => expect(heading("Launch", 2)).toHaveFocus());

    const emptied = rename();
    fireEvent.change(emptied, { target: { value: "   " } });
    fireEvent.submit(emptied.closest("form")!);

    expect(actions.rename).not.toHaveBeenCalled();
  });
});

describe("chat menu group actions", () => {
  it("adds a chat to an existing group", () => {
    const { actions } = renderGroups([
      chat("loose", "Loose chat"),
      member("first", "Plan the launch", 1),
      member("auth", "Fix the login", 1, AUTH),
    ]);

    fireEvent.contextMenu(row("Loose chat"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to group" }));
    const choices = within(screen.getByRole("menu", { name: "Add to group" })).getAllByRole("menuitem");
    expect(choices.map((item) => item.textContent)).toEqual(["Auth", "Launch", "New group"]);
    expect(screen.queryByRole("menuitem", { name: "Remove from group" })).toBeNull();

    fireEvent.click(choices[1]!);

    expect(setCalls(actions)).toEqual([["loose", LAUNCH, undefined]]);
  });

  it("moves a grouped chat to another group or takes it out", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      member("auth", "Fix the login", 1, AUTH),
    ]);

    fireEvent.contextMenu(row("Plan the launch"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to group" }));
    const choices = within(screen.getByRole("menu", { name: "Move to group" })).getAllByRole("menuitem");
    expect(choices.map((item) => item.textContent)).toEqual(["Auth", "New group"]);
    fireEvent.click(choices[0]!);
    expect(setCalls(actions)).toEqual([["first", AUTH, undefined]]);

    fireEvent.contextMenu(row("Plan the launch"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from group" }));
    expect(setCalls(actions).at(-1)).toEqual(["first", null, undefined]);
  });

  it("starts a new group from the chat and opens its name for editing once it is listed", async () => {
    const loose = chat("loose", "Fix the login redirect");
    const { actions, rerenderSnapshot } = renderGroups([loose, chat("other", "Other chat")]);

    fireEvent.contextMenu(row("Fix the login redirect"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Add to group" })).getByRole("menuitem", { name: "New group" }));

    expect(actions.start.mock.calls.map(([target]) => target.id)).toEqual(["loose"]);
    const created = { id: "group-new", name: "Fix the login redirect" };
    actions.emit({ kind: "started", groupId: created.id, conversationId: "loose" });
    rerenderSnapshot(snapshot([{ ...loose, group: { ...created, order: 1 } }, chat("other", "Other chat")]));

    const input = await screen.findByRole("textbox", { name: "Rename group Fix the login redirect" });
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.change(input, { target: { value: "Sign-in" } });
    fireEvent.submit(input.closest("form")!);

    expect(actions.rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(created), "Sign-in");
  });

  it("does not open the name much later when the list was not showing the new group as it was created", () => {
    const loose = chat("loose", "Fix the login redirect");
    const other = chat("other", "Other chat");
    const created = { id: "group-new", name: "Fix the login redirect" };
    const grouped = snapshot([{ ...loose, group: { ...created, order: 1 } }, other]);
    const { actions, rerenderSnapshot } = renderGroups([loose, other]);
    const search = searchField();
    fireEvent.change(search, { target: { value: "other" } });

    actions.emit({ kind: "started", groupId: created.id, conversationId: "loose" });
    rerenderSnapshot(snapshot([loose, other]));
    rerenderSnapshot(grouped);
    expect(screen.queryByRole("button", { name: /^Fix the login redirect, group/u })).toBeNull();
    fireEvent.change(search, { target: { value: "" } });

    expect(heading("Fix the login redirect", 1)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: /^Rename group/u })).toBeNull();
  });

  it("does not open the name when the sidebar was hidden as the group was created", () => {
    const loose = chat("loose", "Fix the login redirect");
    const created = { id: "group-new", name: "Fix the login redirect" };
    const grouped = snapshot([{ ...loose, group: { ...created, order: 1 } }]);
    const { actions, rerenderSnapshot } = renderGroups([loose]);
    rerenderSnapshot(snapshot([loose]), true);

    actions.emit({ kind: "started", groupId: created.id, conversationId: "loose" });
    rerenderSnapshot(grouped, true);
    rerenderSnapshot(grouped);

    expect(heading("Fix the login redirect", 1)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: /^Rename group/u })).toBeNull();
  });

  it("does not open a name for editing after the new group could not be created", () => {
    const loose = chat("loose", "Fix the login redirect");
    const { actions, rerenderSnapshot } = renderGroups([loose, chat("other", "Other chat")]);
    const created = { id: "group-new", name: "Fix the login redirect" };

    actions.emit({ kind: "started", groupId: created.id, conversationId: "loose" });
    actions.emit({ kind: "start-failed", groupId: created.id });
    rerenderSnapshot(snapshot([{ ...loose, group: { ...created, order: 1 } }, chat("other", "Other chat")]));

    expect(heading("Fix the login redirect", 1)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("sends a rename to another group's name as a rename, whatever is listed", () => {
    const { actions } = renderGroups([
      member("solo", "Fix the login redirect", 1, { id: "group-new", name: "Fix the login redirect" }),
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Fix the login redirect" }));
    fireEvent.click(within(groupMenu("Fix the login redirect")).getByRole("menuitem", { name: "Rename group" }));
    const input = screen.getByRole("textbox", { name: "Rename group Fix the login redirect" });
    fireEvent.change(input, { target: { value: "launch" } });
    fireEvent.submit(input.closest("form")!);

    expect(actions.rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "group-new" }), "launch");
    expect(actions.set).not.toHaveBeenCalled();
  });

  it("marks a snoozed group among the groups a chat can join", () => {
    const later = new Date(NOW.getTime() + 3_600_000).toISOString();
    renderGroups([
      chat("loose", "Loose chat"),
      member("first", "Plan the launch", 1),
      member("auth", "Fix the login", 1, AUTH, { snoozedUntil: later }),
    ]);

    fireEvent.contextMenu(row("Loose chat"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to group" }));
    const choices = within(screen.getByRole("menu", { name: "Add to group" })).getAllByRole("menuitem");

    expect(choices.map((item) => item.textContent)).toEqual(["AuthSnoozed", "Launch", "New group"]);
  });

  it("moves a chat up and down inside its group from the menu", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      member("third", "Draft the page", 3),
    ]);

    fireEvent.contextMenu(row("Plan the launch"));
    expect(screen.getByRole("menuitem", { name: "Move up in group" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down in group" }));
    expect(actions.move.mock.calls.map(([target, step]) => [target.id, step])).toEqual([["first", 1]]);

    fireEvent.contextMenu(row("Draft the page"));
    expect(screen.getByRole("menuitem", { name: "Move down in group" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move up in group" }));
    expect(actions.move.mock.calls.map(([target, step]) => [target.id, step]).at(-1)).toEqual(["third", -1]);
  });

  it("moves the focused chat inside its group with Alt and the arrow keys", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      chat("loose", "Loose chat"),
    ]);
    const second = row("Write the announcement");
    expect(second).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown Shift+Space");
    expect(second.getAttribute("aria-description")).toContain("Alt+Up or Alt+Down moves it within its group.");

    fireEvent.keyDown(second, { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(second, { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(second, { key: "ArrowDown", altKey: true, shiftKey: true });
    fireEvent.keyDown(row("Loose chat"), { key: "ArrowUp", altKey: true });

    expect(actions.move.mock.calls.map(([target, step]) => [target.id, step])).toEqual([["second", -1], ["second", 1]]);
    expect(row("Loose chat")).toHaveAttribute("aria-keyshortcuts", "Shift+Space");
  });

  it("moves a chat among the chats the list shows when a search hides part of its group", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      member("third", "Plan the page", 3),
    ]);
    fireEvent.change(searchField(), { target: { value: "plan" } });
    expect(partHeading("Launch", 2, 3)).toBeVisible();

    fireEvent.keyDown(row("Plan the page"), { key: "ArrowUp", altKey: true });
    fireEvent.contextMenu(row("Plan the launch"));
    expect(screen.getByRole("menuitem", { name: "Move up in group" })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down in group" }));

    expect(actions.move.mock.calls.map(([target, step, among]) => [target.id, step, among.map(({ id }) => id)])).toEqual([
      ["third", -1, ["first", "third"]],
      ["first", 1, ["first", "third"]],
    ]);
  });

  it("offers no group actions without the group commands", () => {
    renderSidebar([member("first", "Plan the launch", 1), chat("loose", "Loose chat")]);

    expect(heading("Launch", 1)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Group actions for Launch" })).toBeNull();
    fireEvent.contextMenu(row("Loose chat"));
    expect(screen.getByRole("menuitem", { name: "Rename thread" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Add to group" })).toBeNull();
  });
});

describe("a request to start a group from outside the sidebar", () => {
  function started(actions: ReturnType<typeof groupActions>): string[] {
    return actions.start.mock.calls.map(([target]) => target.id);
  }

  it("starts a group from the named chat", () => {
    const { actions } = renderGroups([chat("other", "Other chat"), chat("open", "Fix the login redirect")]);

    act(() => requestInSidebar({ kind: "create-group", conversationId: "open", currentGroupId: null }));

    expect(started(actions)).toEqual(["open"]);
  });

  describe("while the list hides the chat", () => {
    const elsewhere: Project = { ...project, id: "elsewhere", name: "Elsewhere", path: "/elsewhere" };
    const home = profile("profile-home", "Home", [project.id]);
    const away = profile("profile-away", "Away", [elsewhere.id]);
    const open = chat("open", "Fix the login redirect");
    const other = chat("other", "Other chat", { projectId: elsewhere.id });

    function renderFiltered() {
      const actions = groupActions();
      const view = renderSidebar([open, other], undefined, [], {
        groupActions: actions,
        projects: [project, elsewhere],
        projectProfiles: [home, away],
      });
      return { actions, ...view };
    }

    function chip(name: string): HTMLElement {
      return within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name });
    }

    it("shows all projects and clears the search before the group starts, and names it in view", () => {
      const { actions, rerenderSnapshot } = renderFiltered();
      fireEvent.click(chip("Away"));
      fireEvent.change(searchField(), { target: { value: "other" } });
      expect(screen.queryByRole("button", { name: /^Fix the login redirect,/u })).toBeNull();

      act(() => requestInSidebar({ kind: "create-group", conversationId: "open", currentGroupId: null }));

      expect(started(actions)).toEqual(["open"]);
      expect(chip("All projects")).toHaveAttribute("aria-pressed", "true");
      expect(searchField()).toHaveValue("");
      expect(row("Fix the login redirect")).toBeVisible();

      actions.emit({ kind: "started", groupId: LAUNCH.id, conversationId: "open" });
      rerenderSnapshot({
        ...snapshot([member("open", "Fix the login redirect", 1), other], [], [project, elsewhere]),
        projectProfiles: [home, away],
      });
      expect(screen.getByRole("textbox", { name: "Rename group Launch" })).toHaveFocus();
    });

    it("keeps a profile that already holds the chat", () => {
      const { actions } = renderFiltered();
      fireEvent.click(chip("Home"));
      fireEvent.change(searchField(), { target: { value: "nothing like it" } });

      act(() => requestInSidebar({ kind: "create-group", conversationId: "open", currentGroupId: null }));

      expect(started(actions)).toEqual(["open"]);
      expect(chip("Home")).toHaveAttribute("aria-pressed", "true");
      expect(row("Fix the login redirect")).toBeVisible();
    });

    it("shows the chat in a sidebar that opens for the request", () => {
      const { actions, rerenderSnapshot } = renderFiltered();
      const current = { ...snapshot([open, other], [], [project, elsewhere]), projectProfiles: [home, away] };
      fireEvent.click(chip("Away"));
      rerenderSnapshot(current, true);

      act(() => requestInSidebar({ kind: "create-group", conversationId: "open", currentGroupId: null }));
      expect(started(actions)).toEqual([]);
      rerenderSnapshot(current);

      expect(started(actions)).toEqual(["open"]);
      expect(row("Fix the login redirect")).toBeVisible();
    });

    it("leaves the profile and the search alone when the chat is gone", () => {
      const { actions } = renderFiltered();
      fireEvent.click(chip("Away"));
      fireEvent.change(searchField(), { target: { value: "other" } });

      act(() => requestInSidebar({ kind: "create-group", conversationId: "missing", currentGroupId: null }));

      expect(started(actions)).toEqual([]);
      expect(chip("Away")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("searchbox")).toHaveValue("other");
    });
  });

  it("never groups another chat when the named one already has a group or is gone", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      chat("loose", "Loose chat"),
    ]);

    act(() => requestInSidebar({ kind: "create-group", conversationId: "first", currentGroupId: null }));
    act(() => requestInSidebar({ kind: "create-group", conversationId: "first", currentGroupId: AUTH.id }));
    act(() => requestInSidebar({ kind: "rename-group", conversationId: "first", currentGroupId: AUTH.id }));
    act(() => requestInSidebar({ kind: "create-group", conversationId: "missing", currentGroupId: null }));

    expect(started(actions)).toEqual([]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("opens the name of a group in view, in a section that was folded", () => {
    const settledAt = NOW.toISOString();
    renderGroups([
      chat("loose", "Loose chat"),
      member("open", "Plan the launch", 1),
      member("done", "Draft the page", 2, LAUNCH, { settledAt }),
    ]);
    fireEvent.change(searchField(), { target: { value: "loose" } });

    act(() => requestInSidebar({ kind: "rename-group", conversationId: "done", currentGroupId: LAUNCH.id }));

    const input = screen.getByRole("textbox", { name: "Rename group Launch" });
    expect(input).toHaveFocus();
    expect(input.closest("[data-work-section]")).toHaveAttribute("data-work-section", "done");
    expect(searchField()).toHaveValue("");
  });

  it("keeps the focus in the name when the command palette closes after Rename group", () => {
    const chats = [member("first", "Plan the launch", 1), chat("loose", "Loose chat")];
    const { actions } = renderGroups(chats);
    const loose = row("Loose chat");
    loose.focus();
    function Palette(): React.JSX.Element {
      const [open, setOpen] = useState(true);
      return (
        <SidebarGroupActionsContext.Provider value={actions}>
          <SidebarGroupConversationsContext.Provider value={chats}>
            <CommandPalette
              open={open}
              currentProjectId={project.id}
              projects={[project]}
              conversations={chats}
              newThreadShortcut="⌘N"
              onClose={() => setOpen(false)}
              onSelectProject={vi.fn()}
              onSelectConversation={vi.fn()}
              onNewThread={vi.fn()}
              onNewThreadIn={vi.fn()}
              onAddProject={vi.fn()}
              onOpenSettings={vi.fn()}
              groupChat={chats[0]}
            />
          </SidebarGroupConversationsContext.Provider>
        </SidebarGroupActionsContext.Provider>
      );
    }
    render(<Palette />);
    const search = screen.getByRole("combobox");
    expect(search).toHaveFocus();

    fireEvent.change(search, { target: { value: "rename group" } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(screen.queryByRole("dialog", { name: "Search Inertia" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Rename group Launch" })).toHaveFocus();
  });

  it("waits for a sidebar that has the group commands, then runs once", () => {
    const withoutCommands = renderSidebar([chat("loose", "Loose chat")]);
    act(() => requestInSidebar({ kind: "create-group", conversationId: "loose", currentGroupId: null }));
    withoutCommands.unmount();

    const { actions, rerenderSnapshot } = renderGroups([chat("loose", "Loose chat")]);
    expect(started(actions)).toEqual(["loose"]);

    rerenderSnapshot(snapshot([chat("loose", "Loose chat")]));
    expect(started(actions)).toHaveLength(1);
  });

  it("drops a request that no sidebar took in time", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    act(() => requestInSidebar({ kind: "create-group", conversationId: "loose", currentGroupId: null }));
    now.mockReturnValue(1_000 + SIDEBAR_REQUEST_LIFETIME_MS + 1);

    const { actions } = renderGroups([chat("loose", "Loose chat")]);
    now.mockRestore();

    expect(started(actions)).toEqual([]);
  });
});

describe("sidebar group drag", () => {
  const first = member("first", "Plan the launch", 1);
  const second = member("second", "Write the announcement", 2);
  const loose = chat("loose", "Loose chat");
  const other = chat("other", "Other chat");
  const HEADING_TOP = WORK_SECTION_HEIGHT;
  const FIRST_TOP = HEADING_TOP + WORK_GROUP_HEIGHT;
  const SECOND_TOP = FIRST_TOP + WORK_ROW_HEIGHT;
  const LOOSE_TOP = SECOND_TOP + WORK_ROW_HEIGHT;

  function renderDragList(conversations = [first, second, loose, other]) {
    const view = renderGroups(conversations);
    const list = document.querySelector<HTMLElement>(".project-list")!;
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 600));
    return view;
  }

  function press(element: Element, y: number): void {
    fireEvent.pointerDown(element, { button: 0, buttons: 1, pointerId: 1, clientX: 60, clientY: y });
  }

  function moveTo(y: number, x = 60): void {
    fireEvent.pointerMove(document, { pointerId: 1, buttons: 1, clientX: x, clientY: y });
  }

  function release(y: number, x = 60): void {
    fireEvent.pointerUp(document, { pointerId: 1, buttons: 0, clientX: x, clientY: y });
  }

  function entries(): string[] {
    return listOrder().filter((id) => !id.startsWith("section:"));
  }

  async function settled(): Promise<void> {
    await waitFor(() => expect(document.querySelector(".work-drag-lift")).toBeNull());
  }

  afterEach(async () => {
    release(0);
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });

  it("opens a gap where the chat will join the group and writes the place on release", async () => {
    const { actions } = renderDragList();
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "thread:loose", "thread:other"]);

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(SECOND_TOP + 10);

    expect(currentChatDrag()).toMatchObject({ conversationId: "loose", inList: true, target: null });
    expect(entries()).toEqual(["group:group-launch", "thread:first", "gap", "thread:second", "thread:other"]);
    expect(document.querySelector("[data-work-drag-gap]")!.closest(".work-group-member")).not.toBeNull();
    const lift = document.querySelector(".work-drag-lift")!;
    expect(lift).toHaveAttribute("aria-hidden", "true");
    expect(lift).toHaveTextContent("Loose chat");
    expect(lift.querySelector(".work-drag-lift-row")).toHaveClass("is-member");
    expect(heading("Launch", 2)).toBeVisible();

    moveTo(FIRST_TOP + 10);
    expect(entries()).toEqual(["group:group-launch", "gap", "thread:first", "thread:second", "thread:other"]);

    release(FIRST_TOP + 10);

    expect(setCalls(actions)).toEqual([["loose", LAUNCH, { beforeConversationId: "first" }]]);
    expect(heading("Launch", 3)).toBeVisible();
    await settled();
    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:first", "thread:second", "thread:other"]);
  });

  it("appends below the last member and reorders inside the group", async () => {
    const { actions } = renderDragList();

    press(row("Plan the launch"), FIRST_TOP + 20);
    moveTo(SECOND_TOP + WORK_ROW_HEIGHT - 8);

    expect(entries()).toEqual(["group:group-launch", "thread:second", "gap", "thread:loose", "thread:other"]);

    release(SECOND_TOP + WORK_ROW_HEIGHT - 8);

    expect(setCalls(actions)).toEqual([["first", LAUNCH, { beforeConversationId: null }]]);
    await settled();
  });

  it("takes a member out when it is dropped among the chats outside the group", async () => {
    const { actions } = renderDragList();

    press(row("Plan the launch"), FIRST_TOP + 20);
    moveTo(LOOSE_TOP + 80);

    expect(heading("Launch", 2)).toBeVisible();
    expect(document.querySelector(".work-group-heading")).toHaveClass("is-active");
    expect(row("Write the announcement").closest(".work-group-member")).toHaveClass("is-active-group");
    expect(document.querySelector("[data-work-drag-gap]")!.closest(".work-group-member")).toBeNull();
    expect(document.querySelector(".work-drag-lift-row")).not.toHaveClass("is-member");

    release(LOOSE_TOP + 80);

    expect(setCalls(actions)).toEqual([["first", null, undefined]]);
    expect(heading("Launch", 1)).toBeVisible();
    expect(document.querySelector(".work-group-heading")).not.toHaveClass("is-active");
    expect(row("Write the announcement").closest(".work-group-member")).not.toHaveClass("is-active-group");
    await settled();
  });

  it("writes nothing when the chat is dropped back where it was", async () => {
    const { actions } = renderDragList();

    press(row("Plan the launch"), FIRST_TOP + 20);
    moveTo(FIRST_TOP + 40);
    expect(entries()).toEqual(["group:group-launch", "gap", "thread:second", "thread:loose", "thread:other"]);
    release(FIRST_TOP + 40);
    await settled();

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(LOOSE_TOP + 90);
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "gap", "thread:other"]);
    release(LOOSE_TOP + 90);

    await settled();
    expect(actions.set).not.toHaveBeenCalled();
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "thread:loose", "thread:other"]);
  });

  it("cancels on Escape and when the chat leaves the list", async () => {
    const { actions } = renderDragList();

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    fireEvent.keyDown(window, { key: "Escape" });
    release(FIRST_TOP + 10);

    await settled();
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "thread:loose", "thread:other"]);

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    moveTo(FIRST_TOP + 10, 500);

    expect(document.querySelector(".work-drag-lift")).toBeNull();
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "thread:loose", "thread:other"]);

    release(FIRST_TOP + 10, 500);

    expect(actions.set).not.toHaveBeenCalled();
  });

  it("joins a collapsed group by dropping on its heading", async () => {
    const { actions } = renderDragList();
    fireEvent.click(heading("Launch", 2));

    press(row("Loose chat"), HEADING_TOP + WORK_GROUP_HEIGHT + 20);
    moveTo(HEADING_TOP + 10);

    expect(document.querySelector(".work-group-heading")).toHaveClass("is-drop-target");

    release(HEADING_TOP + 10);

    expect(setCalls(actions)).toEqual([["loose", LAUNCH, { beforeConversationId: null }]]);
    await settled();
  });

  it("holds the dropped place until the write lands and picks nothing up before then", async () => {
    let finish: () => void = () => undefined;
    const { actions, rerenderSnapshot } = renderDragList();
    actions.set.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    release(FIRST_TOP + 10);
    await settled();
    const list = document.querySelector<HTMLElement>(".project-list")!;
    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:first", "thread:second", "thread:other"]);
    expect(list).toHaveAttribute("data-group-write", "pending");

    press(row("Other chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    expect(document.querySelector(".work-drag-lift")).toBeNull();
    release(FIRST_TOP + 10);
    expect(actions.set).toHaveBeenCalledOnce();

    rerenderSnapshot(snapshot([first, second, { ...loose, group: { ...LAUNCH, order: 0.5 } }, other]));
    await act(async () => { finish(); });

    expect(list).not.toHaveAttribute("data-group-write");
    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:first", "thread:second", "thread:other"]);
    press(row("Other chat"), LOOSE_TOP + 20);
    moveTo(SECOND_TOP + 50);
    expect(document.querySelector(".work-drag-lift")).not.toBeNull();
    release(SECOND_TOP + 50);
    expect(actions.set).toHaveBeenCalledTimes(2);
    await settled();
  });

  it("returns the chat to its place when the write fails", async () => {
    const { actions } = renderDragList();
    actions.set.mockRejectedValue(new Error("offline"));

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    release(FIRST_TOP + 10);

    await waitFor(() => expect(entries()).toEqual([
      "group:group-launch",
      "thread:first",
      "thread:second",
      "thread:loose",
      "thread:other",
    ]));
  });

  it("keeps the heading of a group while its only member is dragged out, so the chat can go back in", async () => {
    const solo = member("solo", "Only member", 1);
    const { actions } = renderDragList([solo, loose, other]);
    expect(entries()).toEqual(["group:group-launch", "thread:solo", "thread:loose", "thread:other"]);

    press(row("Only member"), FIRST_TOP + 20);
    moveTo(FIRST_TOP + WORK_ROW_HEIGHT * 2 + 30);

    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:other", "gap"]);
    expect(screen.getByRole("button", { name: /^Launch, group of 1 chat$/u })).toBeVisible();
    expect(document.querySelector(".work-drag-lift-row")).not.toHaveClass("is-member");

    moveTo(HEADING_TOP + 10);

    expect(entries()).toEqual(["group:group-launch", "gap", "thread:loose", "thread:other"]);
    expect(document.querySelector(".work-drag-lift-row")).toHaveClass("is-member");

    release(HEADING_TOP + 10);

    await settled();
    expect(actions.set).not.toHaveBeenCalled();
    expect(entries()).toEqual(["group:group-launch", "thread:solo", "thread:loose", "thread:other"]);
    expect(heading("Launch", 1)).toBeVisible();
  });

  it("keeps two groups where they rest while a chat is dragged between them", async () => {
    const authFirst = member("auth-first", "Rotate the keys", 1, AUTH);
    const authSecond = member("auth-second", "Review the scopes", 2, AUTH);
    const { actions } = renderDragList([first, second, authFirst, authSecond, loose]);
    const resting = ["group:group-auth", "thread:auth-first", "thread:auth-second", "group:group-launch", "thread:first", "thread:second", "thread:loose"];
    expect(entries()).toEqual(resting);
    const authTop = HEADING_TOP;
    const launchTop = authTop + WORK_GROUP_HEIGHT + WORK_ROW_HEIGHT * 2;
    const headings = (): string[] => entries().filter((id) => id.startsWith("group:"));

    press(row("Rotate the keys"), authTop + WORK_GROUP_HEIGHT + 20);
    for (const y of [launchTop + 10, launchTop + WORK_GROUP_HEIGHT + 10, launchTop + WORK_GROUP_HEIGHT + WORK_ROW_HEIGHT + 30, authTop + 10, launchTop + 10]) {
      moveTo(y);
      expect(headings()).toEqual(["group:group-auth", "group:group-launch"]);
    }
    expect(entries()).toEqual(["group:group-auth", "thread:auth-second", "group:group-launch", "gap", "thread:first", "thread:second", "thread:loose"]);

    release(launchTop + 10);

    expect(setCalls(actions)).toEqual([["auth-first", LAUNCH, { beforeConversationId: "first" }]]);
    await settled();
  });

  describe("with the pointer held still", () => {
    const unread = chat("unread", "Unread chat", { markedUnreadAt: NOW.toISOString() });
    const pinned = chat("pinned", "Pinned chat", { pinnedAt: NOW.toISOString() });
    const authFirst = member("auth-first", "Rotate the keys", 1, AUTH);
    const authSecond = member("auth-second", "Review the scopes", 2, AUTH);

    function shown(): string[] {
      return [
        ...listOrder().map((id) => (id === "gap" ? `gap in ${gapGroup()}` : id)),
        ...[...document.querySelectorAll(".work-group-heading.is-drop-target [data-work-focus-id]")]
          .map((node) => `drop on ${(node as HTMLElement).dataset.workFocusId}`),
        ...sectionLabels(),
      ];
    }

    function gapGroup(): string {
      return document.querySelector("[data-work-drag-gap]")!.closest(".work-group-member") ? "a group" : "the list";
    }

    function sectionLabels(): string[] {
      return [...document.querySelectorAll<HTMLElement>("[data-work-section-heading]")]
        .map((node) => node.dataset.workSectionHeading!);
    }

    function hold(y: number, times = 6): string[] {
      moveTo(y);
      const first = shown();
      for (let index = 1; index < times; index += 1) {
        moveTo(y);
        expect(shown()).toEqual(first);
      }
      return first;
    }

    it("saves to the collapsed group under the pointer when the section above empties", async () => {
      toggleSidebarGroup(AUTH.id);
      const { actions } = renderDragList([other, unread, authFirst, authSecond, first, second]);
      const authTop = WORK_SECTION_HEIGHT * 2 + WORK_ROW_HEIGHT;
      const resting = ["group:group-auth", "group:group-launch", "thread:first", "thread:second", "thread:other"];
      expect(listOrder()).toEqual(["thread:unread", ...resting]);

      press(row("Unread chat"), WORK_SECTION_HEIGHT + 20);
      expect(hold(authTop + 16)).toEqual(["gap in the list", ...resting, "drop on group:group-auth", "needs-you", "idle"]);
      expect(heading("Auth", 2)).toBeVisible();
      expect(document.querySelector('[data-work-section-heading="needs-you"] .work-thread-section-count')).toHaveTextContent(/^1$/u);
      release(authTop + 16);
      expect(heading("Auth", 3)).toBeVisible();

      expect(setCalls(actions)).toEqual([["unread", AUTH, { beforeConversationId: null }]]);
      await settled();
      expect(listOrder()).toEqual(resting);
    });

    it("saves at the end of an open group when the section above empties", async () => {
      const { actions } = renderDragList([unread, first, second]);
      const lastBottom = WORK_SECTION_HEIGHT * 2 + WORK_ROW_HEIGHT * 3 + WORK_GROUP_HEIGHT;

      press(row("Unread chat"), WORK_SECTION_HEIGHT + 20);
      expect(hold(lastBottom - 6)).toEqual([
        "group:group-launch",
        "thread:first",
        "thread:second",
        "gap in a group",
        "needs-you",
        "idle",
      ]);
      release(lastBottom - 6);

      expect(setCalls(actions)).toEqual([["unread", LAUNCH, { beforeConversationId: null }]]);
      await settled();
    });

    it("keeps a pinned chat's place while it is over a collapsed group below", async () => {
      toggleSidebarGroup(LAUNCH.id);
      const { actions } = renderDragList([other, first, second, pinned]);
      expect(listOrder()).toEqual(["thread:pinned", "group:group-launch", "thread:other"]);
      const launchTop = WORK_SECTION_HEIGHT + WORK_ROW_HEIGHT;

      press(row("Pinned chat"), WORK_SECTION_HEIGHT + 20);
      expect(hold(launchTop + 24)).toEqual([
        "gap in the list",
        "group:group-launch",
        "thread:other",
        "drop on group:group-launch",
        "idle",
      ]);
      release(launchTop + 24);

      expect(setCalls(actions)).toEqual([["pinned", LAUNCH, { beforeConversationId: null }]]);
      await settled();
    });

    it("keeps the place in its own group while a member is over a collapsed group below", async () => {
      toggleSidebarGroup(LAUNCH.id);
      const { actions } = renderDragList([authFirst, authSecond, first, second]);
      const launchTop = WORK_SECTION_HEIGHT + WORK_GROUP_HEIGHT + WORK_ROW_HEIGHT * 2;

      press(row("Rotate the keys"), WORK_SECTION_HEIGHT + WORK_GROUP_HEIGHT + 20);
      expect(hold(launchTop + 24)).toEqual([
        "group:group-auth",
        "gap in a group",
        "thread:auth-second",
        "group:group-launch",
        "drop on group:group-launch",
        "idle",
      ]);
      expect(heading("Auth", 2)).toBeVisible();
      expect(heading("Launch", 2)).toBeVisible();
      release(launchTop + 24);
      expect(heading("Auth", 1)).toBeVisible();
      expect(heading("Launch", 3)).toBeVisible();

      expect(setCalls(actions)).toEqual([["auth-first", LAUNCH, { beforeConversationId: null }]]);
      await settled();
    });

    it("answers a position the same way whatever was shown before it", async () => {
      toggleSidebarGroup(AUTH.id);
      const { actions } = renderDragList([other, unread, pinned, authFirst, authSecond, first, second, loose]);
      for (const title of ["Unread chat", "Pinned chat", "Plan the launch", "Loose chat"]) {
        const total = WORK_SECTION_HEIGHT * 2 + WORK_GROUP_HEIGHT * 2 + WORK_ROW_HEIGHT * 6;
        const positions = Array.from({ length: Math.ceil(total / 9) }, (_, index) => index * 9 + 4);
        press(row(title), total + 40);
        const down = positions.map((y) => hold(y, 3));
        const up = [...positions].reverse().map((y) => hold(y, 2)).reverse();
        const scattered = positions.map((_, index) => positions[(index * 17) % positions.length]!);
        expect(up).toEqual(down);
        for (const y of scattered) expect(hold(y, 2)).toEqual(down[positions.indexOf(y)]);
        expect(new Set(down.map(String)).size).toBeGreaterThan(3);
        fireEvent.keyDown(window, { key: "Escape" });
        release(0);
        await settled();
      }
      expect(actions.set).not.toHaveBeenCalled();
    });

    it("follows the rows when a live update adds and removes some above it", async () => {
      const { actions, rerenderSnapshot } = renderDragList([unread, first, second, loose]);
      const firstTop = WORK_SECTION_HEIGHT * 2 + WORK_ROW_HEIGHT + WORK_GROUP_HEIGHT;
      const late = chat("late", "Late chat", { markedUnreadAt: NOW.toISOString() });

      press(row("Loose chat"), firstTop + WORK_ROW_HEIGHT * 2 + 20);
      expect(hold(firstTop + WORK_ROW_HEIGHT + 10)).toContain("gap in a group");
      expect(entries()).toEqual(["thread:unread", "group:group-launch", "thread:first", "gap", "thread:second"]);

      rerenderSnapshot(snapshot([unread, late, first, second, loose]));
      expect(entries()).toEqual(["thread:late", "thread:unread", "group:group-launch", "gap", "thread:first", "thread:second"]);
      hold(firstTop + WORK_ROW_HEIGHT + 10);

      rerenderSnapshot(snapshot([first, second, loose]));
      expect(sectionLabels()).toEqual(["idle"]);
      hold(firstTop - WORK_ROW_HEIGHT - WORK_SECTION_HEIGHT + 10);
      expect(entries()).toEqual(["group:group-launch", "gap", "thread:first", "thread:second"]);
      release(firstTop - WORK_ROW_HEIGHT - WORK_SECTION_HEIGHT + 10);

      expect(setCalls(actions)).toEqual([["loose", LAUNCH, { beforeConversationId: "first" }]]);
      await settled();
    });

    it("plans from the scrolled position while the list scrolls under the pointer", async () => {
      const { actions } = renderDragList([unread, first, second, loose, other]);
      const list = document.querySelector<HTMLElement>(".project-list")!;
      const stream = document.querySelector<HTMLElement>(".activity-thread-stream")!;
      vi.mocked(list.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 276, 120));
      vi.spyOn(stream, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, -list.scrollTop, 276, 400));
      let scrollTop = 0;
      Object.defineProperty(list, "scrollTop", {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => { scrollTop = Math.max(0, Math.min(value, 100)); },
      });

      press(row("Unread chat"), WORK_SECTION_HEIGHT + 20);
      moveTo(110);
      expect(shown()[0]).toBe("gap in the list");
      await waitFor(() => expect(scrollTop).toBe(100));
      expect(shown()).toEqual([
        "group:group-launch",
        "thread:first",
        "gap in a group",
        "thread:second",
        "thread:loose",
        "thread:other",
        "needs-you",
        "idle",
      ]);
      hold(110);
      release(110);

      expect(setCalls(actions)).toEqual([["unread", LAUNCH, { beforeConversationId: "second" }]]);
      await settled();
    });
  });

  it("shows the gap of a chat that lands past the listed page", async () => {
    const minutesAgo = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();
    const recent = Array.from({ length: 12 }, (_, index) => chat(`recent-${index}`, `Recent chat ${index}`, { updatedAt: minutesAgo(index) }));
    const oldest = member("oldest", "Oldest chat", 1, LAUNCH, { updatedAt: minutesAgo(600) });
    const { actions } = renderDragList([...recent, oldest]);
    expect(entries().at(-1)).toBe("show-more:idle");
    const outside = FIRST_TOP + WORK_ROW_HEIGHT * 3;

    press(row("Oldest chat"), FIRST_TOP + 20);
    moveTo(outside);

    expect(entries().slice(-2)).toEqual(["gap", "show-more:idle"]);
    release(outside);
    expect(setCalls(actions)).toEqual([["oldest", null, undefined]]);
    await settled();
    expect(entries().slice(-2)).toEqual(["thread:oldest", "show-more:idle"]);
  });

  it("drags a watcher listed on its own to split view only, until it stops watching", async () => {
    const watcher = chat("watcher", "Watcher · Reviewer · Shelved chat");
    const chats = [other, first, second, watcher];
    const watching = watcherLink({ projectId: project.id, watchedConversationId: "shelved", watcherConversationId: "watcher" });
    const { actions, rerenderSnapshot } = renderDragList(chats);
    rerenderSnapshot({ ...snapshot(chats), watchers: [watching] });
    const watcherRow = row("Watcher · Reviewer · Shelved chat");
    expect(watcherRow.querySelector(".thread-watcher-mark")).not.toBeNull();

    press(watcherRow, 400);
    moveTo(FIRST_TOP + 10);
    expect(currentChatDrag()).toMatchObject({ conversationId: "watcher", inList: false });
    expect(document.querySelector(".work-drag-lift")).toBeNull();
    expect(document.querySelector("[data-work-drag-gap]")).toBeNull();
    release(FIRST_TOP + 10);
    expect(actions.set).not.toHaveBeenCalled();

    rerenderSnapshot({ ...snapshot(chats), watchers: [{ ...watching, status: "detached", detachedReason: "user", watchedConversationId: null }] });
    press(row("Watcher · Reviewer · Shelved chat"), 400);
    moveTo(FIRST_TOP + 10);
    expect(document.querySelector(".work-drag-lift")).not.toBeNull();
    release(FIRST_TOP + 10);
    expect(setCalls(actions)).toEqual([["watcher", LAUNCH, { beforeConversationId: "first" }]]);
    await settled();
  });

  it("keeps a chat's watcher under its gap", async () => {
    const watcher = chat("watcher", "Watcher · Reviewer · Loose chat");
    const { rerenderSnapshot } = renderDragList([first, second, loose, watcher, other]);
    rerenderSnapshot({
      ...snapshot([first, second, loose, watcher, other]),
      watchers: [watcherLink({ projectId: project.id, watchedConversationId: "loose", watcherConversationId: "watcher" })],
    });

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(LOOSE_TOP + 40);
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "gap", "watcher:watcher", "thread:other"]);
    moveTo(FIRST_TOP + 10);
    expect(entries()).toEqual(["group:group-launch", "gap", "watcher:watcher", "thread:first", "thread:second", "thread:other"]);
    fireEvent.keyDown(window, { key: "Escape" });
    release(FIRST_TOP + 10);
    await settled();
  });

  it("lists no group of the previous profile or search while a drop is being saved", async () => {
    const elsewhere: Project = { ...project, id: "project-site", name: "Site" };
    const actions = groupActions();
    actions.set.mockReturnValue(new Promise<void>(() => undefined));
    renderSidebar([first, second, loose, chat("site-chat", "Site chat", { projectId: elsewhere.id })], undefined, [], {
      groupActions: actions,
      projects: [project, elsewhere],
      projectProfiles: [profile("site", "Site work", [elsewhere.id])],
      profileActions: profileActionSpies(),
    });
    vi.spyOn(document.querySelector<HTMLElement>(".project-list")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 600));
    const profiles = within(screen.getByRole("toolbar", { name: "Profiles" }));

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    release(FIRST_TOP + 10);
    await settled();
    expect(setCalls(actions)).toEqual([["loose", LAUNCH, { beforeConversationId: "first" }]]);
    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:first", "thread:second", "thread:site-chat"]);

    fireEvent.click(profiles.getByRole("button", { name: "Site work" }));
    expect(entries()).toEqual(["thread:site-chat"]);

    fireEvent.click(profiles.getByRole("button", { name: "All projects" }));
    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:first", "thread:second", "thread:site-chat"]);

    fireEvent.change(searchField(), { target: { value: "Site chat" } });
    expect(entries()).toEqual(["thread:site-chat"]);
  });

  it("shows no hover card and no row hover actions while a chat is dragged", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderDragList();
    const sidebar = document.querySelector<HTMLElement>(".sidebar")!;
    fireEvent.pointerEnter(row("Other chat"));
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Other chat");
    expect(sidebar).not.toHaveClass("is-chat-dragging");

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(SECOND_TOP + 10);

    expect(sidebar).toHaveClass("is-chat-dragging");
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(row("Other chat"));
    fireEvent.pointerEnter(row("Plan the launch"));
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    release(SECOND_TOP + 10);
    await settled();

    expect(sidebar).not.toHaveClass("is-chat-dragging");
    fireEvent.pointerEnter(row("Other chat"));
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Other chat");
    vi.useRealTimers();
  });

  it("cancels the drag when the profile changes and writes nothing", async () => {
    const actions = groupActions();
    renderSidebar([first, second, loose, other], undefined, [], {
      groupActions: actions,
      projectProfiles: [profile("work", "Work", [project.id])],
      profileActions: profileActionSpies(),
    });
    vi.spyOn(document.querySelector<HTMLElement>(".project-list")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 600));

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    expect(document.querySelector(".work-drag-lift")).not.toBeNull();

    fireEvent.click(within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: "Work" }));

    expect(document.querySelector(".work-drag-lift")).toBeNull();
    expect(document.querySelector("[data-work-drag-gap]")).toBeNull();
    expect(currentChatDrag()).toBeNull();
    expect(entries()).toEqual(["group:group-launch", "thread:first", "thread:second", "thread:loose", "thread:other"]);

    release(FIRST_TOP + 10);

    expect(actions.set).not.toHaveBeenCalled();
  });

  it("does not start a list drag while the list is still animating into place", () => {
    renderDragList();
    const stream = document.querySelector<HTMLElement>(".activity-thread-stream")!;
    Object.defineProperty(stream, "getAnimations", { configurable: true, value: () => [{} as Animation] });

    press(row("Loose chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);

    expect(currentChatDrag()).toMatchObject({ conversationId: "loose", inList: false });
    expect(document.querySelector(".work-drag-lift")).toBeNull();
    expect(document.querySelector("[data-work-drag-gap]")).toBeNull();
    release(FIRST_TOP + 10);
  });

  it("does not start a list drag when no open group is listed", () => {
    renderDragList([loose, other]);

    press(row("Loose chat"), 60);
    moveTo(200);

    expect(currentChatDrag()).toMatchObject({ conversationId: "loose", inList: false });
    expect(document.querySelector(".work-drag-lift")).toBeNull();
    expect(document.querySelector("[data-work-drag-gap]")).toBeNull();
    release(200);
  });
});
