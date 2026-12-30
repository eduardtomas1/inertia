import { describe, expect, it, vi } from "vitest";

import { groupPaletteCommands } from "../../src/renderer/src/components/sidebar/groupPaletteCommands";
import type { SidebarGroupActions } from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import { requestInSidebar } from "../../src/renderer/src/utils/sidebarRequests";
import { threadSnoozePresets } from "../../src/shared/thread-organization";
import type { Conversation, WorkspaceRun } from "../../src/shared/contracts";

vi.mock("../../src/renderer/src/utils/sidebarRequests", () => ({ requestInSidebar: vi.fn() }));
const request = vi.mocked(requestInSidebar);

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const STAMP = "2026-12-20T09:00:00.000Z";
const LATER = "2026-12-30T09:00:00.000Z";
const LAUNCH = { id: "group-launch", name: "Launch" };
const AUTH = { id: "group-auth", name: "Auth" };

function chat(id: string, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id,
    title: id,
    status: "idle",
    archivedAt: null,
    settledAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    createdAt: STAMP,
    ...overrides,
  } as Conversation;
}

function member(id: string, order: number, overrides: Partial<Conversation> = {}, group = LAUNCH): Conversation {
  return chat(id, { group: { ...group, order }, ...overrides });
}

function selectionChange(conversationIds: string[], change: unknown): unknown {
  return { type: "conversation.selection.change", payload: { conversationIds, change } };
}

function palette(conversations: Conversation[], current: Conversation, runs: WorkspaceRun[] = []) {
  const actions = {
    set: vi.fn<SidebarGroupActions["set"]>(() => Promise.resolve()),
    move: vi.fn<SidebarGroupActions["move"]>(),
    send: vi.fn<SidebarGroupActions["send"]>(() => Promise.resolve({ type: "request.ok", requestId: "request" })),
    chats: () => ({ conversations, runs }),
    offerUndo: vi.fn<SidebarGroupActions["offerUndo"]>(),
  };
  const list = groupPaletteCommands(actions as unknown as SidebarGroupActions, conversations, runs, current, NOW);
  const run = (id: string): void => list.find((command) => command.id === id)!.run();
  return { actions, list, run };
}

describe("chat group commands in the palette", () => {
  it("offers a chat outside a group the groups it can join and a new group", () => {
    const loose = chat("loose");
    const { actions, list, run } = palette([
      loose,
      member("first", 1),
      member("asleep", 1, { snoozedUntil: LATER }, AUTH),
    ], loose);

    expect(list.map(({ id, group, label, detail }) => [id, group, label, detail])).toEqual([
      ["group:join:group-auth", "Chat group", "Add to group: Auth", "This group is snoozed, so the chat is snoozed with it."],
      ["group:join:group-launch", "Chat group", "Add to group: Launch", undefined],
      ["group:new", "Chat group", "New group from this chat", undefined],
    ]);

    run("group:join:group-launch");
    expect(actions.set).toHaveBeenCalledExactlyOnceWith(loose, LAUNCH);
    run("group:new");
    expect(request).toHaveBeenLastCalledWith({ kind: "create-group", conversationId: "loose", currentGroupId: null });
  });

  it("offers a grouped chat the move, reorder and whole-group commands", () => {
    const first = member("first", 1);
    const { actions, list, run } = palette([
      first,
      member("second", 2),
      member("done", 3, { settledAt: STAMP }),
      member("auth", 1, {}, AUTH),
    ], first);

    expect(list.filter(({ id }) => !id.startsWith("group:snooze:"))
      .map(({ label, detail, disabledReason }) => [label, detail, disabledReason])).toEqual([
      ["Move to group: Auth", undefined, undefined],
      ["New group from this chat", undefined, undefined],
      ["Remove from group", "Launch", undefined],
      ["Move up in group", undefined, "This chat is already first in its group."],
      ["Move down in group", undefined, undefined],
      ["Pin group", "Launch, 3 chats", undefined],
      ["Settle group", "Launch, 3 chats", undefined],
      ["Reopen group", "Launch, 3 chats", undefined],
      ["Rename group", "Launch, 3 chats", undefined],
      ["Ungroup chats", "Launch, 3 chats", undefined],
    ]);

    run("group:new");
    expect(request).toHaveBeenLastCalledWith({ kind: "create-group", conversationId: "first", currentGroupId: LAUNCH.id });
    run("group:rename");
    expect(request).toHaveBeenLastCalledWith({ kind: "rename-group", conversationId: "first", currentGroupId: LAUNCH.id });
    run("group:leave");
    expect(actions.set).toHaveBeenCalledExactlyOnceWith(first, null);
    run("group:up");
    run("group:down");
    expect(actions.move.mock.calls.map(([chat, offset, among]) => [chat.id, offset, among.map(({ id }) => id)]))
      .toEqual([["first", 1, ["first", "second"]]]);
    const sent = (): unknown[] => actions.send.mock.calls.splice(0).map(([command]) => command);
    run("group:pin");
    expect(sent()).toEqual([selectionChange(["first", "second", "done"], { kind: "pin", pinned: true })]);
    run("group:settle");
    expect(sent()).toEqual([selectionChange(["first", "second"], { kind: "settle", settled: true })]);
    run("group:reopen");
    expect(sent()).toEqual([selectionChange(["done"], { kind: "settle", settled: false })]);
    run("group:ungroup");
    expect(sent()).toEqual([{ type: "conversation.group.dissolve", payload: { groupId: LAUNCH.id } }]);
  });

  it("snoozes open chats until the chosen time and wakes only chats still snoozed at execution", ({ onTestFinished }) => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    onTestFinished(() => { vi.useRealTimers(); });
    const first = member("first", 1);
    const { actions, list, run } = palette([
      first,
      member("asleep", 2, { snoozedUntil: LATER }),
      member("busy", 3, { status: "running" }),
      member("done", 4, { settledAt: STAMP }),
    ], first);
    const sent = (): unknown[] => actions.send.mock.calls.splice(0).map(([command]) => command);

    const snoozes = list.filter(({ id }) => id.startsWith("group:snooze:"));
    const presets = threadSnoozePresets(new Date(NOW));
    expect(snoozes.map(({ id }) => id)).toEqual(presets.map(({ id }) => `group:snooze:${id}`));
    expect(snoozes[0]).toMatchObject({ label: expect.stringMatching(/^Snooze group: In 1 hour \(/u), detail: "Launch, 4 chats" });

    run("group:snooze:next-week");
    expect(sent()).toEqual([
      selectionChange(["first", "asleep"], { kind: "snooze", until: presets.find(({ id }) => id === "next-week")!.until }),
    ]);

    run("group:wake");
    expect(sent()).toEqual([selectionChange(["asleep"], { kind: "snooze", until: null })]);

    vi.setSystemTime(new Date(LATER));
    run("group:wake");
    expect(sent()).toEqual([]);
  });

  it("offers to wake a group only while one of its chats is snoozed", () => {
    const only = member("only", 1);
    expect(palette([only], only).list.map(({ id }) => id)).not.toContain("group:wake");
    const done = member("done", 1, { settledAt: STAMP });
    expect(palette([done], done).list.map(({ id }) => id).filter((id) => /snooze|wake/u.test(id))).toEqual([]);
  });

  it("says why a group cannot be settled while its open chats are working", () => {
    const only = member("only", 1, { status: "running", pinnedAt: STAMP });
    const { list } = palette([only], only);

    expect(list.map(({ label, disabledReason }) => [label, disabledReason])).toEqual([
      ["New group from this chat", undefined],
      ["Remove from group", undefined],
      ["Move up in group", "This chat is already first in its group."],
      ["Move down in group", "This chat is already last in its group."],
      ["Unpin group", undefined],
      ["Settle group", "Every open chat in the group is working or waiting for you."],
      ["Rename group", undefined],
      ["Ungroup chats", undefined],
    ]);
  });

  it("offers nothing for an archived chat, a chat an agent runs inside another, or a chat that cannot be grouped", () => {
    const stored = member("stored", 1, { archivedAt: STAMP });
    const child = chat("child", { relationshipToParent: "subagent" });

    expect(palette([stored], stored).list).toEqual([]);
    expect(palette([child], child).list).toEqual([]);
    expect(palette([member("first", 1)], chat("watcher")).list).toEqual([]);
  });
});
