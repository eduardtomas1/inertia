import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { SidebarGroupActions } from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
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
import { requestInSidebar, SIDEBAR_REQUEST_LIFETIME_MS } from "../../src/renderer/src/utils/sidebarRequests";
import type { ConversationShell, Project } from "../../src/shared/contracts";
import {
  conversation,
  openSearch,
  project,
  renderSidebar,
  SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
  snapshot,
} from "./sidebar-work-fixtures";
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

function groupActions(): { [Key in keyof SidebarGroupActions]: ReturnType<typeof vi.fn<SidebarGroupActions[Key]>> } {
  return {
    set: vi.fn<SidebarGroupActions["set"]>(() => Promise.resolve()),
    rename: vi.fn<SidebarGroupActions["rename"]>(),
    dissolve: vi.fn<SidebarGroupActions["dissolve"]>(),
    createChat: vi.fn<SidebarGroupActions["createChat"]>(),
  };
}

function renderGroups(conversations: ConversationShell[], projects?: Project[]) {
  const actions = groupActions();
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

  it("shows on member rows only what differs between the members", () => {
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
    expect(branched.querySelector(".activity-thread-context-text")).toBeNull();
    expect(branched.querySelector(".activity-thread-provider")).toBeNull();

    const mixed = row("Update the guide");
    expect(mixed.querySelector(".activity-thread-context-text")).toHaveTextContent(/^Docs$/u);
    expect(mixed.querySelector(".activity-thread-provider")).not.toBeNull();
    expect(mixed.querySelector(".activity-thread-branch")).toBeNull();
    expect(row("Rotate the keys").querySelector(".activity-thread-context-text")).toHaveTextContent(/^Studio$/u);

    const alike = row("Tidy the board");
    expect(alike.closest(".activity-thread")).toHaveClass("is-single-line");
    expect(alike.querySelector(".activity-thread-context")).toBeNull();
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

    expect(heading("Launch", 1).closest("[data-work-section]")).toHaveAttribute("data-work-section", "idle");

    fireEvent.click(screen.getByRole("button", { name: "Settled 2" }));

    const settled = heading("Launch", 2);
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

    fireEvent.change(openSearch(), { target: { value: "launch" } });

    expect(heading("Launch", 2)).toHaveAttribute("aria-expanded", "true");
    expect(row("Write the announcement")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Loose chat,/u })).toBeNull();
  });

  it("counts only the chats listed for the chosen project", () => {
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

    expect(heading("Launch", 1)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Plan the launch,/u })).toBeNull();
    expect(row("Write the announcement")).toBeVisible();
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

  it("applies pin, settle and snooze to every listed member", () => {
    const view = renderGroups([
      member("first", "Plan the launch", 1, LAUNCH, { pinnedAt: NOW.toISOString() }),
      member("second", "Write the announcement", 2),
    ]);
    const open = (): void => {
      fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    };

    open();
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Pin group" }));
    expect(view.props.onPinConversation.mock.calls.map(([target, pinned]) => [target.id, pinned]))
      .toEqual([["second", true]]);

    open();
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Settle group" }));
    expect(view.props.onSettleConversation.mock.calls.map(([target]) => target.id)).toEqual(["first", "second"]);

    open();
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Snooze group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Snooze group" })).getAllByRole("menuitem")[0]!);
    expect(view.onSnoozeConversation.mock.calls.map(([target]) => target.id)).toEqual(["first", "second"]);
    expect(view.onSnoozeConversation.mock.calls.every(([, until]) => typeof until === "string")).toBe(true);
  });

  it("offers to unpin a fully pinned group and to reopen a settled one", () => {
    const stamp = NOW.toISOString();
    const view = renderGroups([
      member("first", "Plan the launch", 1, LAUNCH, { pinnedAt: stamp }),
      member("done", "Draft the page", 1, AUTH, { settledAt: stamp }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Unpin group" }));
    expect(view.props.onPinConversation.mock.calls.map(([target, pinned]) => [target.id, pinned]))
      .toEqual([["first", false]]);

    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Group actions for Auth" }));
    fireEvent.click(within(groupMenu("Auth")).getByRole("menuitem", { name: "Reopen group" }));
    expect(view.props.onRestoreConversation.mock.calls.map(([target]) => target.id)).toEqual(["done"]);
  });

  it("starts a chat in the group and ungroups its chats", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
    ]);

    fireEvent.contextMenu(heading("Launch", 2), { clientX: 40, clientY: 60 });
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "New chat in group" }));
    expect(actions.createChat).toHaveBeenCalledExactlyOnceWith(project, LAUNCH);

    fireEvent.contextMenu(heading("Launch", 2), { clientX: 40, clientY: 60 });
    fireEvent.click(within(groupMenu("Launch")).getByRole("menuitem", { name: "Ungroup chats" }));
    expect(actions.dissolve).toHaveBeenCalledExactlyOnceWith(LAUNCH);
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

  it("starts a new group named after the chat and opens its name for editing", async () => {
    const loose = chat("loose", "Fix the login redirect");
    const { actions, rerenderSnapshot } = renderGroups([loose, chat("other", "Other chat")]);

    fireEvent.contextMenu(row("Fix the login redirect"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Add to group" })).getByRole("menuitem", { name: "New group" }));

    expect(setCalls(actions)).toEqual([[
      "loose",
      { id: expect.stringMatching(/^[0-9a-f-]{36}$/u), name: "Fix the login redirect" },
      undefined,
    ]]);
    const created = actions.set.mock.calls[0]![1]!;

    rerenderSnapshot(snapshot([{ ...loose, group: { ...created, order: 1 } }, chat("other", "Other chat")]));

    const input = await screen.findByRole("textbox", { name: "Rename group Fix the login redirect" });
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.change(input, { target: { value: "Sign-in" } });
    fireEvent.submit(input.closest("form")!);

    expect(actions.rename).toHaveBeenCalledExactlyOnceWith(created, "Sign-in");
  });

  it("joins the existing group when a new group is given that group's name", async () => {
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

    expect(actions.rename).not.toHaveBeenCalled();
    expect(setCalls(actions)).toEqual([["solo", LAUNCH, undefined]]);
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
  it("groups the named chat and opens the new name for editing", async () => {
    const open = chat("open", "Fix the login redirect");
    const { actions, rerenderSnapshot } = renderGroups([chat("other", "Other chat"), open]);

    act(() => requestInSidebar({ kind: "create-group", conversationId: "open" }));

    expect(setCalls(actions)).toEqual([[
      "open",
      { id: expect.stringMatching(/^[0-9a-f-]{36}$/u), name: "Fix the login redirect" },
      undefined,
    ]]);
    const created = actions.set.mock.calls[0]![1]!;
    rerenderSnapshot(snapshot([chat("other", "Other chat"), { ...open, group: { ...created, order: 1 } }]));

    const input = await screen.findByRole("textbox", { name: "Rename group Fix the login redirect" });
    await waitFor(() => expect(input).toHaveFocus());
  });

  it("never groups another chat when the named one already has a group or is gone", () => {
    const { actions } = renderGroups([
      member("first", "Plan the launch", 1),
      chat("loose", "Loose chat"),
    ]);

    act(() => requestInSidebar({ kind: "create-group", conversationId: "first" }));
    act(() => requestInSidebar({ kind: "create-group", conversationId: "missing" }));

    expect(setCalls(actions)).toEqual([]);
  });

  it("waits for a sidebar that has the group commands, then runs once", () => {
    const withoutCommands = renderSidebar([chat("loose", "Loose chat")]);
    act(() => requestInSidebar({ kind: "create-group", conversationId: "loose" }));
    withoutCommands.unmount();

    const { actions, rerenderSnapshot } = renderGroups([chat("loose", "Loose chat")]);
    expect(setCalls(actions)).toEqual([["loose", { id: expect.any(String), name: "Loose chat" }, undefined]]);

    rerenderSnapshot(snapshot([chat("loose", "Loose chat")]));
    expect(setCalls(actions)).toHaveLength(1);
  });

  it("drops a request that no sidebar took in time", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    act(() => requestInSidebar({ kind: "create-group", conversationId: "loose" }));
    now.mockReturnValue(1_000 + SIDEBAR_REQUEST_LIFETIME_MS + 1);

    const { actions } = renderGroups([chat("loose", "Loose chat")]);
    now.mockRestore();

    expect(setCalls(actions)).toEqual([]);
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
    expect(heading("Launch", 3)).toBeVisible();

    moveTo(FIRST_TOP + 10);
    expect(entries()).toEqual(["group:group-launch", "gap", "thread:first", "thread:second", "thread:other"]);

    release(FIRST_TOP + 10);

    expect(setCalls(actions)).toEqual([["loose", LAUNCH, { beforeConversationId: "first" }]]);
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

    expect(heading("Launch", 1)).toBeVisible();
    expect(document.querySelector("[data-work-drag-gap]")!.closest(".work-group-member")).toBeNull();
    expect(document.querySelector(".work-drag-lift-row")).not.toHaveClass("is-member");

    release(LOOSE_TOP + 80);

    expect(setCalls(actions)).toEqual([["first", null, undefined]]);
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
    expect(entries()).toEqual(["group:group-launch", "thread:loose", "thread:first", "thread:second", "thread:other"]);

    press(row("Other chat"), LOOSE_TOP + 20);
    moveTo(FIRST_TOP + 10);
    expect(document.querySelector(".work-drag-lift")).toBeNull();
    release(FIRST_TOP + 10);
    expect(actions.set).toHaveBeenCalledOnce();

    rerenderSnapshot(snapshot([first, second, { ...loose, group: { ...LAUNCH, order: 0.5 } }, other]));
    await act(async () => { finish(); });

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
    expect(screen.getByRole("button", { name: /^Launch, group of 0 chats/u })).toBeVisible();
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
