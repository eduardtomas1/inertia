import { act, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { groupPaletteCommands } from "../../src/renderer/src/components/sidebar/groupPaletteCommands";
import { useConversationGroupMenu } from "../../src/renderer/src/components/sidebar/conversationGroupMenu";
import {
  SidebarGroupActionsProvider,
  useSidebarGroupActions,
  type SidebarGroupActions,
} from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import {
  GROUP_TOGGLES_STORAGE_KEY,
  toggleSidebarGroup,
} from "../../src/renderer/src/components/sidebar/sidebarGroupToggles";
import { loadGroupActions, loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import type { ConversationShell, Project, ServerEvent, WorkspaceRun } from "../../src/shared/contracts";
import type { ConversationPlace } from "../../src/shared/conversation-selection";
import type { WatcherLinkView } from "../../src/shared/watcher";
import type { ProjectProfile } from "../../src/shared/project-profiles";
import type { ConversationGroup, ConversationGroupRoster, ConversationGroupSnooze } from "../../src/shared/conversation-groups";
import {
  conversation,
  searchField,
  project,
  renderSidebar,
  runningRun,
  SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
  snapshot,
} from "./sidebar-work-fixtures";
import { profile } from "./work-scope-fixtures";
import { link } from "./watcher-fixtures";

const LAUNCH = { id: "group-launch", name: "Launch" };
const AUTH = { id: "group-auth", name: "Auth" };
const NOW = new Date();
const STAMP = NOW.toISOString();
const LATER = new Date(NOW.getTime() + 3 * 3_600_000).toISOString();

function chat(id: string, title: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return conversation(id, title, NOW, overrides);
}

function member(
  id: string,
  title: string,
  order: number,
  overrides: Partial<ConversationShell> = {},
  group = LAUNCH,
): ConversationShell {
  return chat(id, title, { group: { ...group, order }, ...overrides });
}

function changed(
  snoozed: ConversationGroupSnooze | null = null,
  previous: ConversationGroupRoster | null = null,
  current: ConversationGroup | null = null,
): ServerEvent {
  return { type: "request.result", requestId: "request", result: { kind: "conversation.group.changed", snoozed, previous, current } };
}

function renderController(
  conversations: ConversationShell[],
  options: {
    runs?: WorkspaceRun[];
    reply?: (command: CommandWithoutId) => Promise<ServerEvent>;
    projects?: Project[];
    projectProfiles?: ProjectProfile[];
  } = {},
) {
  const sent: CommandWithoutId[] = [];
  const passive: boolean[] = [];
  const view = renderSidebar(conversations, undefined, options.runs, {
    projects: options.projects,
    projectProfiles: options.projectProfiles,
    groupRun: (_key, command, runOptions) => {
      sent.push(command);
      passive.push(runOptions?.passive === true);
      return options.reply ? options.reply(command) : Promise.resolve(changed());
    },
  });
  const take = (): CommandWithoutId[] => sent.splice(0);
  return { sent, passive, take, ...view };
}

function place(chat: ConversationShell): ConversationPlace {
  return {
    conversationId: chat.id,
    pinnedAt: chat.pinnedAt ?? null,
    settledAt: chat.settledAt,
    markedUnreadAt: chat.markedUnreadAt ?? null,
    lastViewedAt: chat.lastViewedAt ?? null,
    snoozedUntil: chat.snoozedUntil ?? null,
    group: chat.group ?? null,
  };
}

function renderSelection(conversations: ConversationShell[], options: { runs?: WorkspaceRun[] } = {}) {
  const chats = new Map(conversations.map((chat) => [chat.id, chat]));
  return renderController(conversations, {
    ...options,
    reply: (command) => {
      if (command.type !== "conversation.selection.change") return Promise.resolve(changed());
      const { conversationIds, change } = command.payload;
      return Promise.resolve({
        type: "request.result",
        requestId: "request",
        result: {
          kind: "conversation.selection.changed",
          change,
          snoozedWithGroup: null,
          previous: conversationIds.map((id) => place(chats.get(id)!)),
        },
      });
    },
  });
}

function chooseGroupAction(group: string, name: string): void {
  fireEvent.click(screen.getByRole("button", { name: `Group actions for ${group}` }));
  fireEvent.click(within(screen.getByRole("menu", { name: `Group actions for ${group}` })).getByRole("menuitem", { name }));
}

function notice(): HTMLElement {
  return document.querySelector<HTMLElement>(".sidebar-footer .sidebar-undo-notice")!;
}

function undo(label: string): void {
  fireEvent.click(within(notice()).getByRole("button", { name: label }));
}

function row(title: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${title},`, "u") });
}

function payload(command: CommandWithoutId): Record<string, unknown> {
  return "payload" in command ? { ...command.payload } : {};
}

function payloads(commands: CommandWithoutId[]): unknown[] {
  return commands.map((command) => [command.type, payload(command)]);
}

beforeAll(async () => {
  await Promise.all([loadThreadActions(), loadGroupActions()]);
});

afterEach(() => {
  vi.useRealTimers();
  const toggled: unknown = JSON.parse(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY) ?? "[]");
  if (Array.isArray(toggled)) toggled.forEach((key) => toggleSidebarGroup(String(key)));
  window.localStorage.removeItem(GROUP_TOGGLES_STORAGE_KEY);
  window.localStorage.removeItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY);
});

describe("whole-group actions", () => {
  const first = member("first", "Plan the launch", 1, { markedUnreadAt: STAMP, lastViewedAt: STAMP });
  const asleep = member("asleep", "Book the venue", 2, { snoozedUntil: LATER });
  const working = member("working", "Write the announcement", 3, { status: "running" });
  const done = member("done", "Draft the page", 4, { settledAt: STAMP });
  const stored = member("stored", "Old notes", 5, { archivedAt: STAMP });
  const everyone = [first, asleep, working, done, stored];

  it("settles every chat in the group that can be settled, listed or not, and undoes it as one action", async () => {
    const view = renderSelection(everyone, { runs: [runningRun(working)] });

    chooseGroupAction("Launch", "Settle group");

    const change = { kind: "settle", settled: true };
    expect(payloads(view.take())).toEqual([
      ["conversation.selection.change", { conversationIds: ["first", "asleep"], change }],
    ]);
    expect(view.passive.every(Boolean)).toBe(true);
    expect(view.props.onSettleConversation).not.toHaveBeenCalled();
    expect(notice()).toBeEmptyDOMElement();
    await waitFor(() => expect(notice()).toHaveTextContent("Settled group"));

    undo("Undo settled group Launch");

    expect(payloads(view.take())).toEqual([
      ["conversation.selection.restore", { change, snoozedWithGroup: null, previous: [place(first), place(asleep)] }],
    ]);
    expect(notice()).toBeEmptyDOMElement();
  });

  it("reopens the settled chats that are not listed under the heading and undoes it", async () => {
    const view = renderSelection(everyone);
    const change = { kind: "settle", settled: false };

    chooseGroupAction("Launch", "Reopen group");
    expect(payloads(view.take())).toEqual([["conversation.selection.change", { conversationIds: ["done"], change }]]);
    await waitFor(() => expect(notice()).toHaveTextContent("Reopened group"));

    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(payloads(view.take())).toEqual([
      ["conversation.selection.restore", { change, snoozedWithGroup: null, previous: [place(done)] }],
    ]);
  });

  it("snoozes the group and gives each chat back the snooze it had", async () => {
    const view = renderSelection(everyone);

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Group actions for Launch" }))
      .getByRole("menuitem", { name: "Snooze group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Snooze group" })).getAllByRole("menuitem").at(-1)!);

    const [snooze] = view.take();
    const change = { kind: "snooze", until: expect.any(String) };
    expect(payloads([snooze!])).toEqual([
      ["conversation.selection.change", { conversationIds: ["first", "asleep"], change }],
    ]);
    const { until } = payload(snooze!).change as { until: string };
    expect(Date.parse(until)).toBeGreaterThan(NOW.getTime());
    await waitFor(() => expect(notice()).toHaveTextContent("Snoozed group"));

    undo("Undo snoozed group Launch");

    expect(payloads(view.take())).toEqual([
      ["conversation.selection.restore", {
        change: { kind: "snooze", until },
        snoozedWithGroup: null,
        previous: [place(first), place(asleep)],
      }],
    ]);
  });

  it("wakes the snoozed chats and puts their snooze back on undo", async () => {
    const view = renderSelection(everyone);
    const change = { kind: "snooze", until: null };

    fireEvent.click(screen.getByRole("button", { name: "Group actions for Launch" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Group actions for Launch" }))
      .getByRole("menuitem", { name: "Snooze group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Snooze group" })).getByRole("menuitem", { name: "Unsnooze" }));

    expect(payloads(view.take())).toEqual([["conversation.selection.change", { conversationIds: ["asleep"], change }]]);
    await waitFor(() => expect(notice()).toHaveTextContent("Unsnoozed group"));

    undo("Undo unsnoozed group Launch");
    expect(payloads(view.take())).toEqual([
      ["conversation.selection.restore", { change, snoozedWithGroup: null, previous: [place(asleep)] }],
    ]);
  });

  it("pins the chats that are not pinned and unpins only those on undo", async () => {
    const view = renderSelection([{ ...first, pinnedAt: STAMP }, asleep, working, done, stored]);
    const change = { kind: "pin", pinned: true };

    chooseGroupAction("Launch", "Pin group");

    expect(payloads(view.take())).toEqual([
      ["conversation.selection.change", { conversationIds: ["asleep", "working", "done"], change }],
    ]);
    expect(view.props.onPinConversation).not.toHaveBeenCalled();
    await waitFor(() => expect(notice()).toHaveTextContent("Pinned group"));

    undo("Undo pinned group Launch");

    expect(payloads(view.take())).toEqual([
      ["conversation.selection.restore", { change, snoozedWithGroup: null, previous: [asleep, working, done].map(place) }],
    ]);
  });

  it("offers no undo for a whole-group action the runtime refused", async () => {
    const view = renderController(everyone, { reply: () => Promise.reject(new Error("offline")) });

    chooseGroupAction("Launch", "Settle group");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(view.take()).toHaveLength(1);
    expect(notice()).toBeEmptyDOMElement();
  });

  it("ungroups the chats and puts back exactly what the runtime took apart, archived chats included", async () => {
    const previous = { group: LAUNCH, members: everyone.map(({ id, group }) => ({ conversationId: id, order: group!.order })) };
    const view = renderController(everyone, {
      reply: (command) => Promise.resolve(changed(null, command.type === "conversation.group.dissolve" ? previous : null)),
    });

    chooseGroupAction("Launch", "Ungroup chats");

    expect(payloads(view.take())).toEqual([["conversation.group.dissolve", { groupId: LAUNCH.id }]]);
    expect(notice()).toBeEmptyDOMElement();
    await waitFor(() => expect(notice()).toHaveTextContent("Ungrouped"));

    undo("Undo ungrouped Launch");

    expect(payloads(view.take())).toEqual([["conversation.group.restore", { previous, leavingGroupId: null }]]);
  });

  it("keeps the undo of an ungroup while any of its chats is still ungrouped", async () => {
    const previous = { group: LAUNCH, members: [{ conversationId: "first", order: 1 }, { conversationId: "asleep", order: 2 }] };
    const view = renderController([first, asleep], { reply: () => Promise.resolve(changed(null, previous)) });
    const loose = { ...first, group: null };

    chooseGroupAction("Launch", "Ungroup chats");
    await waitFor(() => expect(notice()).toHaveTextContent("Ungrouped"));
    view.rerenderSnapshot(snapshot([loose, { ...asleep, group: null }]));
    view.rerenderSnapshot(snapshot([loose, { ...asleep, group: { ...AUTH, order: 1 } }]));
    expect(notice()).toHaveTextContent("Ungrouped");

    view.rerenderSnapshot(snapshot([{ ...first, group: { ...AUTH, order: 2 } }, { ...asleep, group: { ...AUTH, order: 1 } }]));
    expect(notice()).toBeEmptyDOMElement();
  });

  it("offers no undo when the group could not be taken apart", async () => {
    renderController(everyone, { reply: () => Promise.reject(new Error("offline")) });

    chooseGroupAction("Launch", "Ungroup chats");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(notice()).toBeEmptyDOMElement();
  });

  it("drops the undo once every chat has changed again", async () => {
    const view = renderSelection([first, asleep]);

    chooseGroupAction("Launch", "Settle group");
    await waitFor(() => expect(notice()).toHaveTextContent("Settled group"));
    view.take();
    view.rerenderSnapshot(snapshot([{ ...first, settledAt: STAMP }, { ...asleep, settledAt: STAMP }]));
    view.rerenderSnapshot(snapshot([first, { ...asleep, settledAt: STAMP }]));
    expect(notice()).toHaveTextContent("Settled group");

    view.rerenderSnapshot(snapshot([first, asleep]));
    expect(notice()).toBeEmptyDOMElement();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.sent).toEqual([]);
  });
});

describe("joining a snoozed group", () => {
  const loose = chat("loose", "Fix the login");
  const asleep = member("asleep", "Rotate the keys", 1, { snoozedUntil: LATER }, AUTH);
  const snoozed = { conversationId: "loose", groupId: AUTH.id, until: LATER };

  async function join(view: ReturnType<typeof renderController>, title: string, submenu: string): Promise<void> {
    fireEvent.contextMenu(row(title));
    fireEvent.click(screen.getByRole("menuitem", { name: submenu }));
    fireEvent.click(within(screen.getByRole("menu", { name: submenu })).getByRole("menuitem", { name: /^Auth/u }));
    await waitFor(() => expect(notice()).toHaveTextContent("Joined Auth, snoozed"));
    view.take();
  }

  it("says the chat was snoozed with the group and takes it out again on undo", async () => {
    const view = renderController([loose, asleep], {
      reply: (command) => Promise.resolve(changed(command.type === "conversation.group.set" ? snoozed : null, null, AUTH)),
    });

    await join(view, "Fix the login", "Add to group");
    undo("Undo joined Auth, snoozed (Fix the login)");

    await waitFor(() => expect(view.sent).toHaveLength(2));
    expect(payloads(view.take())).toEqual([
      ["conversation.group.set", { conversationId: "loose", group: null, expectedGroupId: AUTH.id }],
      ["conversation.update", { conversationId: "loose", snoozedUntil: null }],
    ]);
  });

  it("returns a chat to its place in the group it came from", async () => {
    const mover = member("loose", "Fix the login", 1);
    const previous = { group: LAUNCH, members: [{ conversationId: "loose", order: 1.5 }] };
    const view = renderController([mover, member("next", "Plan the launch", 2), asleep], {
      reply: (command) => Promise.resolve(
        command.type === "conversation.group.set" ? changed(snoozed, previous, AUTH) : changed(),
      ),
    });

    await join(view, "Fix the login", "Move to group");
    undo("Undo joined Auth, snoozed (Fix the login)");

    await waitFor(() => expect(view.sent).toHaveLength(2));
    expect(payloads(view.take())).toEqual([
      ["conversation.group.restore", { previous, leavingGroupId: AUTH.id }],
      ["conversation.update", { conversationId: "loose", snoozedUntil: null }],
    ]);
  });

});

describe("undoing a single change to a group", () => {
  const first = member("first", "Plan the launch", 1);
  const second = member("second", "Write the announcement", 2);
  const loose = chat("loose", "Fix the login");
  const keys = member("keys", "Rotate the keys", 1, {}, AUTH);
  const place = { group: LAUNCH, members: [{ conversationId: "second", order: 2 }] };

  function reply(result: ServerEvent) {
    return { reply: () => Promise.resolve(result) };
  }

  function choose(title: string, submenu: string, item: string): void {
    fireEvent.contextMenu(row(title));
    fireEvent.click(screen.getByRole("menuitem", { name: submenu }));
    fireEvent.click(within(screen.getByRole("menu", { name: submenu })).getByRole("menuitem", { name: item }));
  }

  it("puts a chat back that was removed from its group", async () => {
    const view = renderController([first, second], reply(changed(null, place)));

    fireEvent.contextMenu(row("Write the announcement"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from group" }));
    await waitFor(() => expect(notice()).toHaveTextContent("Removed from Launch"));
    view.take();
    undo("Undo removed from Launch (Write the announcement)");

    expect(payloads(view.take())).toEqual([["conversation.group.restore", { previous: place, leavingGroupId: null }]]);
  });

  it("moves a chat back to the group it came from", async () => {
    const view = renderController([first, second, keys], reply(changed(null, place, AUTH)));

    choose("Write the announcement", "Move to group", "Auth");
    await waitFor(() => expect(notice()).toHaveTextContent("Joined Auth"));
    view.take();
    undo("Undo joined Auth (Write the announcement)");

    expect(payloads(view.take())).toEqual([["conversation.group.restore", { previous: place, leavingGroupId: AUTH.id }]]);
  });

  it("takes a chat out again that had no group before", async () => {
    const view = renderController([loose, keys], reply(changed(null, null, AUTH)));

    choose("Fix the login", "Add to group", "Auth");
    expect(payloads(view.take())).toEqual([
      ["conversation.group.set", { conversationId: "loose", group: AUTH, expectedGroupId: null }],
    ]);
    await waitFor(() => expect(notice()).toHaveTextContent("Joined Auth"));
    undo("Undo joined Auth (Fix the login)");

    expect(payloads(view.take())).toEqual([
      ["conversation.group.set", { conversationId: "loose", group: null, expectedGroupId: AUTH.id }],
    ]);
  });

  it("drops the undo once the chat has left the group again", async () => {
    const view = renderController([loose, keys], reply(changed(null, null, AUTH)));
    choose("Fix the login", "Add to group", "Auth");
    await waitFor(() => expect(notice()).toHaveTextContent("Joined Auth"));

    view.rerenderSnapshot(snapshot([{ ...loose, group: { ...AUTH, order: 2 } }, keys]));
    expect(notice()).toHaveTextContent("Joined Auth");
    view.rerenderSnapshot(snapshot([loose, keys]));

    expect(notice()).toBeEmptyDOMElement();
  });

  function rename(from: string, to: string): void {
    chooseGroupAction(from, "Rename group");
    const input = screen.getByRole("textbox", { name: `Rename group ${from}` });
    fireEvent.change(input, { target: { value: to } });
    fireEvent.submit(input.closest("form")!);
  }

  it("gives a renamed group its name back", async () => {
    const previous = { group: LAUNCH, members: [{ conversationId: "first", order: 1 }, { conversationId: "second", order: 2 }] };
    const view = renderController([first, second], reply(changed(null, previous, { ...LAUNCH, name: "Release" })));

    rename("Launch", "Release");
    await waitFor(() => expect(notice()).toHaveTextContent("Renamed group"));
    view.take();
    undo("Undo renamed group Release");

    expect(payloads(view.take())).toEqual([["conversation.group.restore", { previous, leavingGroupId: LAUNCH.id }]]);
  });

  it("says which group a renamed group joined and takes it apart again", async () => {
    const previous = { group: AUTH, members: [{ conversationId: "keys", order: 1 }, { conversationId: "stored", order: 2 }] };
    const view = renderController([first, second, keys], reply(changed(null, previous, LAUNCH)));

    rename("Auth", "launch");
    await waitFor(() => expect(notice()).toHaveTextContent("Joined Launch"));
    view.take();
    undo("Undo joined Launch (Rotate the keys)");

    expect(payloads(view.take())).toEqual([["conversation.group.restore", { previous, leavingGroupId: LAUNCH.id }]]);
  });

  it("offers nothing for a chat that only changed places in its group, or for a change that did nothing", async () => {
    for (const result of [changed(null, place, LAUNCH), changed()]) {
      const actions: { current: SidebarGroupActions | null } = { current: null };
      const wrapper = ({ children }: { children: ReactNode }) => (
        <SidebarGroupActionsProvider snapshot={snapshot([first, second])} run={() => Promise.resolve(result)} createConversation={() => undefined}>
          {children}
        </SidebarGroupActionsProvider>
      );
      const events: string[] = [];
      renderHook(() => { actions.current = useSidebarGroupActions(); }, { wrapper });
      actions.current!.subscribe(({ kind }) => events.push(kind));
      await actions.current!.set(second, LAUNCH, { beforeConversationId: "first" });
      expect(events).toEqual([]);
    }
  });
});

describe("starting, renaming and reordering", () => {
  const loose = chat("loose", "Fix the login redirect");
  const other = chat("other", "Other chat");

  function startGroup(): void {
    fireEvent.contextMenu(row("Fix the login redirect"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to group" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Add to group" })).getByRole("menuitem", { name: "New group" }));
  }

  function startedGroup(command: CommandWithoutId): { id: string; name: string } {
    if (command.type !== "conversation.group.set" || !command.payload.group) throw new Error("no group was started");
    return command.payload.group;
  }

  it("names a new group after the chat and opens the name for editing when it is listed", async () => {
    const view = renderController([loose, other]);

    startGroup();

    const created = startedGroup(view.sent[0]!);
    expect(created).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/u), name: "Fix the login redirect" });
    view.rerenderSnapshot(snapshot([{ ...loose, group: { ...created, order: 1 } }, other]));

    const input = await screen.findByRole("textbox", { name: "Rename group Fix the login redirect" });
    await waitFor(() => expect(input).toHaveFocus());
    view.take();
    fireEvent.change(input, { target: { value: "Sign-in" } });
    fireEvent.submit(input.closest("form")!);

    expect(payloads(view.take())).toEqual([["conversation.group.rename", { groupId: created.id, name: "Sign-in" }]]);
  });

  describe("from outside the list", () => {
    const elsewhere: Project = { ...project, id: "elsewhere", name: "Elsewhere", path: "/elsewhere" };
    const away = profile("profile-away", "Away", [elsewhere.id]);
    const noActions = {} as SidebarGroupActions;

    function newGroupFromPalette(chats: readonly ConversationShell[], from: ConversationShell): void {
      act(() => groupPaletteCommands(noActions, chats, [], from, NOW.getTime()).find(({ id }) => id === "group:new")!.run());
    }

    it("shows the chat and names its group when the current profile does not hold it", () => {
      const chats = [loose, chat("away", "Away chat", { projectId: elsewhere.id })];
      const setup = { projects: [project, elsewhere], projectProfiles: [away] };
      const view = renderController(chats, setup);
      fireEvent.click(screen.getByRole("button", { name: "Away" }));
      expect(screen.queryByRole("button", { name: /^Fix the login redirect,/u })).toBeNull();

      newGroupFromPalette(chats, loose);
      const created = startedGroup(view.sent[0]!);
      view.rerenderSnapshot({
        ...snapshot([{ ...loose, group: { ...created, order: 1 } }, chats[1]!], [], setup.projects),
        projectProfiles: setup.projectProfiles,
      });

      expect(screen.getByRole("button", { name: "All projects" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("textbox", { name: "Rename group Fix the login redirect" })).toHaveFocus();
    });

    it("unfolds Settled for a settled chat", () => {
      const settled = { ...loose, settledAt: STAMP };
      const view = renderController([settled, other]);
      expect(screen.getByRole("button", { name: "Settled 1" })).toHaveAttribute("aria-expanded", "false");

      newGroupFromPalette([settled, other], settled);
      const created = startedGroup(view.sent[0]!);
      view.rerenderSnapshot(snapshot([{ ...settled, group: { ...created, order: 1 } }, other]));

      expect(screen.getByRole("button", { name: "Settled 1" })).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("textbox", { name: "Rename group Fix the login redirect" })).toHaveFocus();
    });

    it("lists as many entries as it takes to show the group", () => {
      const pinned = Array.from({ length: 12 }, (_, index) => chat(`pinned-${index}`, `Pinned ${index}`, { pinnedAt: STAMP }));
      const view = renderController([...pinned, loose]);
      expect(screen.queryByRole("button", { name: /^Fix the login redirect,/u })).toBeNull();

      newGroupFromPalette([...pinned, loose], loose);
      const created = startedGroup(view.sent[0]!);
      view.rerenderSnapshot(snapshot([...pinned, { ...loose, group: { ...created, order: 1 } }]));

      expect(screen.getByRole("textbox", { name: "Rename group Fix the login redirect" })).toHaveFocus();
    });
  });

  it("forgets a new group that could not be created", async () => {
    const view = renderController([loose, other], { reply: () => Promise.reject(new Error("offline")) });

    startGroup();
    const created = startedGroup(view.sent[0]!);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    view.rerenderSnapshot(snapshot([{ ...loose, group: { ...created, order: 1 } }, other]));

    expect(screen.getByRole("button", { name: /^Fix the login redirect, group of 1 chat/u })).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("reports a rename that snoozed the group's only chat with the group it joined", async () => {
    const solo = member("solo", "Fix the login", 1, {}, { id: "group-solo", name: "Sign-in" });
    const asleep = member("asleep", "Rotate the keys", 1, { snoozedUntil: LATER }, AUTH);
    const previous = {
      group: { id: "group-solo", name: "Sign-in" },
      members: [{ conversationId: "solo", order: 1 }, { conversationId: "stored", order: 2 }],
    };
    const view = renderController([solo, asleep], {
      reply: (command) => Promise.resolve(command.type === "conversation.group.rename"
        ? changed({ conversationId: "solo", groupId: AUTH.id, until: LATER }, previous, AUTH)
        : changed()),
    });

    chooseGroupAction("Sign-in", "Rename group");
    const input = screen.getByRole("textbox", { name: "Rename group Sign-in" });
    fireEvent.change(input, { target: { value: "auth" } });
    fireEvent.submit(input.closest("form")!);

    expect(payloads(view.take())).toEqual([["conversation.group.rename", { groupId: "group-solo", name: "auth" }]]);
    await waitFor(() => expect(notice()).toHaveTextContent("Joined Auth, snoozed"));

    undo("Undo joined Auth, snoozed (Fix the login)");
    await waitFor(() => expect(view.sent).toHaveLength(2));
    expect(payloads(view.take())).toEqual([
      ["conversation.group.restore", { previous, leavingGroupId: AUTH.id }],
      ["conversation.update", { conversationId: "solo", snoozedUntil: null }],
    ]);
  });

  it("asks for one place per press, so quick repeats add up before the list has caught up", () => {
    const first = member("first", "Plan the launch", 1);
    const second = member("second", "Write the announcement", 2);
    const third = member("third", "Draft the page", 3);
    const amongConversationIds = ["first", "second", "third"];
    const view = renderController([first, second, third]);

    fireEvent.keyDown(row("Draft the page"), { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(row("Draft the page"), { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(row("Draft the page"), { key: "ArrowDown", altKey: true });
    fireEvent.contextMenu(row("Plan the launch"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down in group" }));

    expect(payloads(view.take())).toEqual([
      ["conversation.group.move", { conversationId: "third", offset: -1, amongConversationIds }],
      ["conversation.group.move", { conversationId: "third", offset: -1, amongConversationIds }],
      ["conversation.group.move", { conversationId: "third", offset: 1, amongConversationIds }],
      ["conversation.group.move", { conversationId: "first", offset: 1, amongConversationIds }],
    ]);
  });

  it("names only the listed chats when a search hides part of the group", () => {
    const view = renderController([
      member("first", "Plan the launch", 1),
      member("second", "Write the announcement", 2),
      member("third", "Plan the page", 3),
      member("fourth", "Plan the talk", 4),
    ]);
    fireEvent.change(searchField(), { target: { value: "plan" } });

    fireEvent.keyDown(row("Plan the talk"), { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(row("Plan the talk"), { key: "ArrowUp", altKey: true });

    const move = ["conversation.group.move", {
      conversationId: "fourth",
      offset: -1,
      amongConversationIds: ["first", "third", "fourth"],
    }];
    expect(payloads(view.take())).toEqual([move, move]);
  });

  it("starts a chat in the group with the group's label", () => {
    const view = renderController([member("first", "Plan the launch", 1), member("second", "Write the announcement", 2)]);

    chooseGroupAction("Launch", "New chat in group");

    expect(view.onCreateGroupChat).toHaveBeenCalledExactlyOnceWith(project, { kind: "defaults" }, { group: LAUNCH });
  });
});

describe("group items in a chat's actions menu, in the sidebar and the chat header", () => {
  function menuFor(conversations: ConversationShell[], current: ConversationShell, watchers: WatcherLinkView[] = []) {
    const sent: CommandWithoutId[] = [];
    const wrapper = ({ children }: { children: ReactNode }): React.JSX.Element => (
      <SidebarGroupActionsProvider
        snapshot={{ ...snapshot(conversations), watchers }}
        run={(_key, command) => {
          sent.push(command);
          return Promise.resolve(changed());
        }}
        createConversation={vi.fn()}
      >
        {children}
      </SidebarGroupActionsProvider>
    );
    return { sent, menu: renderHook(() => useConversationGroupMenu(current, []), { wrapper }).result.current };
  }

  it("offers the same joins, moves and removal as the sidebar and sends the same commands", () => {
    const first = member("first", "Plan the launch", 1);
    const second = member("second", "Write the announcement", 2);
    const auth = member("auth", "Rotate the keys", 1, { snoozedUntil: LATER }, AUTH);
    const { sent, menu } = menuFor([first, second, auth], first);

    expect(menu?.groups).toEqual([{ ...AUTH, snoozed: true }]);
    expect(menu?.onMoveUp).toBeUndefined();
    act(() => {
      menu?.onMoveDown?.();
      menu?.onLeave();
      menu?.onJoin({ ...AUTH, snoozed: true });
    });

    expect(payloads(sent)).toEqual([
      ["conversation.group.move", { conversationId: "first", offset: 1, amongConversationIds: ["first", "second"] }],
      ["conversation.group.set", { conversationId: "first", group: null, expectedGroupId: LAUNCH.id }],
      ["conversation.group.set", { conversationId: "first", group: AUTH, expectedGroupId: LAUNCH.id }],
    ]);
  });

  it("offers nothing for an archived chat, a chat run inside another, or a chat the runtime does not hold yet", () => {
    const stored = member("stored", "Old notes", 1, { archivedAt: STAMP });
    const child = chat("child", "Child", { relationshipToParent: "subagent" });

    expect(menuFor([stored], stored).menu).toBeUndefined();
    expect(menuFor([child], child).menu).toBeUndefined();
    expect(menuFor([stored], chat("draft", "Draft")).menu).toBeUndefined();
  });

  it("offers nothing for a watcher until it stops watching, wherever the menu is opened", () => {
    const watcher = chat("watcher", "Reviewer");
    const watching = link({ watcherConversationId: "watcher", watchedConversationId: "first", status: "watching" });

    expect(menuFor([member("first", "Plan the launch", 1), watcher], watcher, [watching]).menu).toBeUndefined();
    expect(menuFor([member("first", "Plan the launch", 1), watcher], watcher, [{ ...watching, status: "detached" }]).menu?.groups)
      .toEqual([{ ...LAUNCH, snoozed: false }]);
  });

  it("offers nothing outside the provider", () => {
    expect(renderHook(() => useConversationGroupMenu(chat("loose", "Loose chat"), [])).result.current).toBeUndefined();
  });
});
