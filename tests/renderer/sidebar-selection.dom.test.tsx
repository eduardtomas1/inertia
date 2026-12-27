import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { WORK_GROUP_HEIGHT, WORK_ROW_HEIGHT, WORK_SECTION_HEIGHT } from "../../src/renderer/src/hooks/useSidebarWorkIndex";
import { loadSelectionActions, loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import type { ConversationShell, Project, ServerEvent, WorkspaceRun } from "../../src/shared/contracts";
import type { ConversationSelectionChange } from "../../src/shared/conversation-selection";
import type { ProjectProfile } from "../../src/shared/project-profiles";
import type { WatcherLinkView } from "../../src/shared/watcher";
import { conversation, project, renderSidebar, runningRun, searchField, snapshot, SIDEBAR_WORK_SECTIONS_STORAGE_KEY } from "./sidebar-work-fixtures";
import { link } from "./watcher-fixtures";
import { profile } from "./work-scope-fixtures";

const LAUNCH = { id: "group-launch", name: "Launch" };
const NOW = new Date();
const STAMP = NOW.toISOString();
const LATER = "2999-01-01T09:00:00.000Z";

function chat(id: string, minutesAgo: number, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return conversation(id, `Chat ${id}`, new Date(NOW.getTime() - minutesAgo * 60_000), overrides);
}

function member(id: string, order: number, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return chat(id, 0, { group: { ...LAUNCH, order }, ...overrides });
}

const LOOSE = [chat("a", 1), chat("b", 2), chat("c", 3), chat("d", 4), chat("e", 5)];

interface Options {
  platform?: string;
  runs?: WorkspaceRun[];
  watchers?: WatcherLinkView[];
  projects?: Project[];
  projectProfiles?: ProjectProfile[];
  fail?: boolean;
}

function renderSelection(conversations: ConversationShell[], options: Options = {}) {
  const sent: CommandWithoutId[] = [];
  let current = conversations;
  const onSelect = vi.fn();
  const changed = (change: ConversationSelectionChange, ids: readonly string[]): ServerEvent => {
    const previous = current.filter(({ id }) => ids.includes(id)).map((item) => ({
      conversationId: item.id,
      pinnedAt: item.pinnedAt ?? null,
      settledAt: item.settledAt,
      markedUnreadAt: item.markedUnreadAt ?? null,
      lastViewedAt: item.lastViewedAt,
      snoozedUntil: item.snoozedUntil ?? null,
      group: item.group ?? null,
    }));
    return {
      type: "request.result",
      requestId: "request",
      result: { kind: "conversation.selection.changed", change, snoozedWithGroup: null, previous },
    };
  };
  const view = renderSidebar(conversations, onSelect, options.runs, {
    platform: options.platform ?? "darwin",
    projects: options.projects,
    projectProfiles: options.projectProfiles,
    groupRun: (_key, command) => {
      sent.push(command);
      if (options.fail) return Promise.reject(new Error("Refused"));
      return Promise.resolve(command.type === "conversation.selection.change"
        ? changed(command.payload.change, command.payload.conversationIds)
        : { type: "request.ok", requestId: "request" });
    },
  });
  const show = (next: ConversationShell[]): void => {
    current = next;
    act(() => view.rerenderSnapshot({
      ...snapshot(next, options.runs ?? [], options.projects),
      ...(options.watchers ? { watchers: options.watchers } : {}),
    }));
  };
  if (options.watchers) show(conversations);
  return { ...view, sent, onSelect, show };
}

function row(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`.project-list [data-work-focus-id="thread:${id}"]`)!;
}

function selected(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".project-list .is-selected [data-work-focus-id]")]
    .map((node) => node.dataset.workFocusId!.replace("thread:", ""));
}

function status(): string {
  return document.querySelector("[data-sidebar-selection-status]")!.textContent;
}

function pick(...ids: string[]): void {
  for (const id of ids) fireEvent.click(row(id), { metaKey: true });
}

async function choose(on: string, name: string | RegExp, submenu?: string): Promise<void> {
  fireEvent.contextMenu(row(on), { clientX: 20, clientY: 20 });
  const menu = screen.getByRole("menu", { name: /^Actions for \d+ chats?$/u });
  if (submenu) fireEvent.click(within(menu).getByRole("menuitem", { name: submenu }));
  await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name })));
}

function changes(sent: CommandWithoutId[]): unknown[] {
  return sent.map((command) => (command.type === "conversation.selection.change"
    ? [command.payload.conversationIds, command.payload.change]
    : [command.type]));
}

function notice(): HTMLElement {
  return document.querySelector<HTMLElement>(".sidebar-undo-notice")!;
}

beforeAll(async () => {
  await Promise.all([loadSelectionActions(), loadThreadActions()]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("selecting chats with the pointer", () => {
  it.each([
    ["darwin", { metaKey: true }, { ctrlKey: true }],
    ["win32", { ctrlKey: true }, { metaKey: true }],
    ["linux", { ctrlKey: true }, { metaKey: true }],
  ])("toggles with this system's own key on %s", (platform, own, foreign) => {
    const { onSelect } = renderSelection(LOOSE, { platform });
    fireEvent.click(row("b"), own);
    fireEvent.click(row("d"), own);
    expect(selected()).toEqual(["b", "d"]);
    fireEvent.click(row("b"), own);
    expect(selected()).toEqual(["d"]);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(row("c"), foreign);
    if (platform === "darwin") {
      expect(selected()).toEqual(["d"]);
      expect(onSelect).not.toHaveBeenCalled();
    } else {
      expect(selected()).toEqual([]);
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "c" }));
    }
  });

  it("takes a range in the order shown and re-aims it from the same starting chat", () => {
    renderSelection([member("first", 1), member("second", 2), ...LOOSE]);
    pick("second");
    fireEvent.click(row("c"), { shiftKey: true });
    expect(selected()).toEqual(["second", "a", "b", "c"]);
    fireEvent.click(row("a"), { shiftKey: true });
    expect(selected()).toEqual(["second", "a"]);
    pick("e");
    fireEvent.click(row("d"), { shiftKey: true });
    expect(selected()).toEqual(["second", "a", "d", "e"]);
  });

  it("opens a chat and clears the selection with a plain click", () => {
    const { onSelect } = renderSelection(LOOSE);
    pick("a", "b");
    fireEvent.click(row("b"));
    expect(selected()).toEqual([]);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "b" }));
    expect(status()).toBe("Selection cleared");
  });

  it("drops chats that leave the list", () => {
    const { show } = renderSelection(LOOSE);
    pick("a", "b", "c");
    show(LOOSE.filter(({ id }) => id !== "b"));
    expect(selected()).toEqual(["a", "c"]);
    fireEvent.change(searchField(), { target: { value: "Chat c" } });
    expect(selected()).toEqual(["c"]);
    fireEvent.change(searchField(), { target: { value: "" } });
    expect(selected()).toEqual(["c"]);
  });

  it("extends from the chat still selected once the last one touched has left the list", () => {
    const { show } = renderSelection(LOOSE);
    pick("a", "b", "b");
    show(LOOSE.filter(({ id }) => id !== "b"));
    fireEvent.click(row("d"), { shiftKey: true });
    expect(selected()).toEqual(["a", "c", "d"]);
  });

  it("clears when the profile changes and when a search widens to all projects", () => {
    const elsewhere: Project = { ...project, id: "project-docs", name: "Docs", path: "/workspace/docs" };
    renderSelection([...LOOSE, chat("far", 6, { projectId: elsewhere.id })], {
      projects: [project, elsewhere],
      projectProfiles: [profile("profile-home", "Home", [project.id])],
    });
    pick("a", "b");
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name: "Home" }));
    expect(selected()).toEqual([]);
    fireEvent.change(searchField(), { target: { value: "Chat" } });
    pick("a", "b");
    expect(selected()).toEqual(["a", "b"]);
    fireEvent.click(screen.getByRole("button", { name: "Search all projects" }));
    expect(row("far")).toBeVisible();
    expect(selected()).toEqual([]);
    expect(status()).toBe("Selection cleared");
  });
});

describe("selecting chats with the keyboard", () => {
  it("toggles with Shift+Space, extends with Shift and the arrows, and opens nothing", () => {
    const { onSelect } = renderSelection(LOOSE);
    row("b").focus();
    expect(fireEvent.keyDown(row("b"), { key: " ", shiftKey: true })).toBe(false);
    expect(selected()).toEqual(["b"]);
    fireEvent.keyDown(row("b"), { key: "ArrowDown", shiftKey: true });
    expect(document.activeElement).toBe(row("c"));
    fireEvent.keyDown(row("c"), { key: "ArrowDown", shiftKey: true });
    expect(selected()).toEqual(["b", "c", "d"]);
    fireEvent.keyDown(row("d"), { key: "ArrowUp", shiftKey: true });
    expect(selected()).toEqual(["b", "c"]);
    fireEvent.keyDown(row("c"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("d"));
    expect(selected()).toEqual(["b", "c"]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clears with Escape only after an open menu has closed", () => {
    renderSelection(LOOSE);
    pick("a", "b");
    row("a").focus();
    fireEvent.keyDown(row("a"), { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu", { name: "Actions for 2 chats" })).toBeVisible();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(selected()).toEqual(["a", "b"]);
    expect(fireEvent.keyDown(row("a"), { key: "Escape" })).toBe(false);
    expect(selected()).toEqual([]);
    expect(fireEvent.keyDown(row("a"), { key: "Escape" })).toBe(true);
  });

  it("moves the whole selection inside its group with Alt and the arrows", async () => {
    const { sent } = renderSelection([member("one", 1), member("two", 2), member("three", 3), member("four", 4)]);
    pick("two", "three");
    fireEvent.keyDown(row("three"), { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(row("three"), { key: "ArrowDown", altKey: true });
    pick("one");
    fireEvent.keyDown(row("three"), { key: "ArrowUp", altKey: true });
    await act(async () => undefined);
    expect(changes(sent)).toEqual([
      [["two", "three"], { kind: "group", group: LAUNCH, anchor: { conversationId: "one", side: "before" } }],
      [["two", "three"], { kind: "group", group: LAUNCH, anchor: { conversationId: "four", side: "after" } }],
    ]);
  });
});

describe("what a selection says", () => {
  it("counts it aloud, marks each row and says what its menu acts on", () => {
    renderSelection(LOOSE);
    expect(status()).toBe("");
    expect(row("a")).toHaveAccessibleDescription(expect.stringContaining("Shift+Space selects it."));
    pick("a");
    expect(status()).toBe("1 chat selected");
    pick("c");
    expect(status()).toBe("2 chats selected. Shift+F10 opens actions for them.");
    expect(row("a")).toHaveAccessibleName(/^Chat a, Selected,/u);
    expect(row("b")).toHaveAccessibleName(/^Chat b, (?!Selected)/u);
    expect(row("c")).toHaveAccessibleDescription(expect.stringContaining("press Shift+F10 for actions on 2 chats. Shift+Space deselects it."));
    expect(within(row("a").parentElement!).queryByRole("button", { name: "Settle Chat a" })).toBeNull();
    expect(within(row("b").parentElement!).getByRole("button", { name: "Settle Chat b" })).toBeInTheDocument();
  });

  it("opens the usual menu and clears the selection on a chat outside it", () => {
    renderSelection(LOOSE);
    pick("a", "b");
    fireEvent.contextMenu(row("d"));
    expect(screen.getByRole("menu", { name: "Thread actions for Chat d" })).toBeVisible();
    expect(selected()).toEqual([]);
  });
});

describe("acting on a selection", () => {
  it("settles only the chats that can be settled, with one command and one undo", async () => {
    const working = chat("working", 0, { status: "running" });
    const { sent, show } = renderSelection([...LOOSE, working], { runs: [runningRun(working)] });
    pick("a", "b", "working");
    await choose("a", "Settle 2 chats");
    expect(changes(sent.splice(0))).toEqual([[["a", "b"], { kind: "settle", settled: true }]]);
    show([...LOOSE, working].map((item) => (["a", "b"].includes(item.id) ? { ...item, settledAt: STAMP } : item)));
    expect(within(notice()).getByText("Settled 2 chats")).toBeVisible();
    fireEvent.click(within(notice()).getByRole("button", { name: "Undo settled 2 chats" }));
    expect(sent).toEqual([{
      type: "conversation.selection.restore",
      payload: {
        change: { kind: "settle", settled: true },
        snoozedWithGroup: null,
        previous: [expect.objectContaining({ conversationId: "a", settledAt: null }), expect.objectContaining({ conversationId: "b", settledAt: null })],
      },
    }]);
  });

  it("keeps the undo while any of the chats still holds the change", async () => {
    const { show } = renderSelection(LOOSE);
    pick("a", "b");
    await choose("a", "Settle 2 chats");
    const settled = (...ids: string[]) => LOOSE.map((item) => (ids.includes(item.id) ? { ...item, settledAt: STAMP } : item));
    show(settled("a", "b"));
    show(settled("b"));
    expect(within(notice()).getByRole("button", { name: "Undo settled 2 chats" })).toBeVisible();
    show(settled());
    expect(notice()).toHaveAttribute("data-visible", "false");
  });

  it("pins, snoozes, groups and ungroups with the count in the wording", async () => {
    const { sent } = renderSelection([member("in", 1, { pinnedAt: STAMP }), ...LOOSE]);
    pick("in", "a", "b");
    await choose("a", "Pin 2 chats");
    await choose("a", "Launch", "Move 3 chats to group");
    await choose("a", "Remove 1 chat from group");
    await choose("a", /^Tomorrow/u, "Snooze 3 chats");
    expect(changes(sent)).toEqual([
      [["a", "b"], { kind: "pin", pinned: true }],
      [["in", "a", "b"], { kind: "group", group: LAUNCH, anchor: null }],
      [["in"], { kind: "group", group: null, anchor: null }],
      [["in", "a", "b"], { kind: "snooze", until: expect.any(String) }],
    ]);
  });

  it("starts a group from the selection, named after its first chat and ready to rename", async () => {
    const { sent, show } = renderSelection(LOOSE);
    pick("c", "b");
    await choose("c", "New group", "Add 2 chats to group");
    const [command] = sent;
    if (command?.type !== "conversation.selection.change" || command.payload.change.kind !== "group") throw new Error("Expected a group change");
    const { group } = command.payload.change;
    expect(command.payload.conversationIds).toEqual(["b", "c"]);
    expect(group?.name).toBe("Chat b");
    show(LOOSE.map((item) => {
      const order = ["b", "c"].indexOf(item.id) + 1;
      return order > 0 ? { ...item, group: { ...group!, order } } : item;
    }));
    expect(screen.getByRole("textbox", { name: "Rename group Chat b" })).toBeVisible();
  });

  it("keeps the selection and offers no undo when the server refuses", async () => {
    renderSelection(LOOSE, { fail: true });
    pick("a", "b");
    await choose("a", "Settle 2 chats");
    expect(selected()).toEqual(["a", "b"]);
    expect(notice()).toHaveAttribute("data-visible", "false");
  });

  it("closes the menu when the selection changes underneath it", () => {
    const { show } = renderSelection(LOOSE);
    pick("a", "b", "c");
    fireEvent.contextMenu(row("a"));
    show(LOOSE.filter(({ id }) => id !== "c"));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(selected()).toEqual(["a", "b"]);
  });
});

describe("dragging a selection", () => {
  const FIRST_TOP = WORK_SECTION_HEIGHT + WORK_GROUP_HEIGHT;
  const SECOND_TOP = FIRST_TOP + WORK_ROW_HEIGHT;
  const LOOSE_TOP = SECOND_TOP + WORK_ROW_HEIGHT;
  const chats = [member("first", 1), member("second", 2), ...LOOSE];

  function measure(): void {
    vi.spyOn(document.querySelector<HTMLElement>(".project-list")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 276, 900));
  }

  function lift(id: string, from: number, to: number): void {
    fireEvent.pointerDown(row(id), { button: 0, buttons: 1, pointerId: 1, clientX: 60, clientY: from });
    fireEvent.pointerMove(document, { pointerId: 1, buttons: 1, clientX: 60, clientY: from + 10 });
    fireEvent.pointerMove(document, { pointerId: 1, buttons: 1, clientX: 60, clientY: to });
  }

  async function release(y: number): Promise<void> {
    fireEvent.pointerUp(document, { pointerId: 1, buttons: 0, clientX: 60, clientY: y });
    await waitFor(() => expect(document.querySelector(".work-drag-lift")).toBeNull());
  }

  function listed(): string[] {
    return [...document.querySelectorAll<HTMLElement>(".project-list [data-work-focus-id^=\"thread:\"], .project-list [data-work-drag-gap]")]
      .map((node) => node.dataset.workFocusId?.replace("thread:", "") ?? "gap");
  }

  it("carries every selected chat to one place and commits them together", async () => {
    const { sent } = renderSelection(chats);
    measure();
    pick("c", "a");
    lift("c", LOOSE_TOP + 2 * WORK_ROW_HEIGHT + 20, SECOND_TOP + 4);
    expect(document.querySelector(".work-drag-lift")).toHaveTextContent("And 1 more");
    expect(listed()).toEqual(["first", "a", "gap", "second", "b", "d", "e"]);
    await release(SECOND_TOP + 4);
    expect(changes(sent)).toEqual([[["a", "c"], { kind: "group", group: LAUNCH, anchor: { conversationId: "second", side: "before" } }]]);
    expect(selected()).toEqual(["a", "c"]);
  });

  it("carries the selection out of a group and changes nothing when it lands where it was", async () => {
    const { sent } = renderSelection(chats);
    measure();
    pick("first", "second");
    lift("first", FIRST_TOP + 20, FIRST_TOP + 30);
    await release(FIRST_TOP + 30);
    expect(sent).toEqual([]);
    lift("first", FIRST_TOP + 20, LOOSE_TOP + 2 * WORK_ROW_HEIGHT);
    await release(LOOSE_TOP + 2 * WORK_ROW_HEIGHT);
    expect(changes(sent)).toEqual([[["first", "second"], { kind: "group", group: null, anchor: null }]]);
  });

  it("keeps the whole selection where it is and says why when one chat cannot move", async () => {
    window.localStorage.setItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY, "snoozed");
    const { sent } = renderSelection([...chats, chat("asleep", 9, { snoozedUntil: LATER })]);
    measure();
    pick("a", "asleep");
    const before = listed();
    lift("a", LOOSE_TOP + 20, SECOND_TOP + 4);
    expect(status()).toBe("Can’t move settled or snoozed chats");
    expect(document.querySelector(".work-drag-lift")).toHaveTextContent("Can’t move settled or snoozed chats");
    expect(listed()).toEqual(before.map((id) => (id === "a" ? "gap" : id)));
    await release(SECOND_TOP + 4);
    expect(sent).toEqual([]);
    expect(selected()).toEqual(["a", "asleep"]);
  });

  it("explains that a watcher cannot be grouped, in the drag and in the menu", async () => {
    const watcher = chat("watcher", 1);
    const { sent } = renderSelection([...chats, watcher], {
      watchers: [link({ projectId: project.id, watcherConversationId: "watcher", watchedConversationId: "elsewhere" })],
    });
    measure();
    pick("b", "watcher");
    lift("b", LOOSE_TOP + 60, SECOND_TOP + 4);
    expect(status()).toBe("Can’t group a watcher");
    await release(SECOND_TOP + 4);
    fireEvent.contextMenu(row("b"));
    expect(screen.getByRole("menuitem", { name: "Add 2 chats to group" })).toHaveAttribute("aria-disabled", "true");
    expect(sent).toEqual([]);
  });

  it("clears the selection when a chat outside it is dragged", async () => {
    renderSelection(chats);
    measure();
    pick("a", "b");
    lift("d", LOOSE_TOP + 3 * WORK_ROW_HEIGHT + 20, SECOND_TOP + 4);
    expect(selected()).toEqual([]);
    await release(SECOND_TOP + 4);
  });
});
