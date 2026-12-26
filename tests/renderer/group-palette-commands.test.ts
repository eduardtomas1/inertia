import { describe, expect, it, vi } from "vitest";

import { groupPaletteCommands } from "../../src/renderer/src/components/sidebar/groupPaletteCommands";
import type { SidebarGroupActions } from "../../src/renderer/src/components/sidebar/SidebarGroupActions";
import type { Conversation, WorkspaceRun } from "../../src/shared/contracts";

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

function palette(conversations: Conversation[], current: Conversation, runs: WorkspaceRun[] = []) {
  const actions = {
    set: vi.fn<SidebarGroupActions["set"]>(() => Promise.resolve()),
    start: vi.fn<SidebarGroupActions["start"]>(),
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
    expect(actions.start).toHaveBeenCalledExactlyOnceWith(loose);
  });

  it("offers a grouped chat the move, reorder and whole-group commands", () => {
    const first = member("first", 1);
    const { actions, list, run } = palette([
      first,
      member("second", 2),
      member("done", 3, { settledAt: STAMP }),
      member("auth", 1, {}, AUTH),
    ], first);

    expect(list.map(({ label, detail, disabledReason }) => [label, detail, disabledReason])).toEqual([
      ["Move to group: Auth", undefined, undefined],
      ["New group from this chat", undefined, undefined],
      ["Remove from group", "Launch", undefined],
      ["Move up in group", undefined, "This chat is already first in its group."],
      ["Move down in group", undefined, undefined],
      ["Pin group", "Launch, 3 chats", undefined],
      ["Settle group", "Launch, 3 chats", undefined],
      ["Reopen group", "Launch, 3 chats", undefined],
      ["Ungroup chats", "Launch, 3 chats", undefined],
    ]);

    run("group:leave");
    expect(actions.set).toHaveBeenCalledExactlyOnceWith(first, null);
    run("group:up");
    run("group:down");
    expect(actions.move.mock.calls.map(([chat, offset, among]) => [chat.id, offset, among.map(({ id }) => id)]))
      .toEqual([["first", 1, ["first", "second"]]]);
    const sent = (): unknown[] => actions.send.mock.calls.splice(0).map(([command]) => command);
    run("group:pin");
    expect(sent()).toEqual(["first", "second", "done"].map((conversationId) => (
      { type: "conversation.update", payload: { conversationId, pinned: true } }
    )));
    run("group:settle");
    expect(sent()).toEqual(["first", "second"].map((conversationId) => (
      { type: "conversation.settle", payload: { conversationId } }
    )));
    run("group:reopen");
    expect(sent()).toEqual([{ type: "conversation.unsettle", payload: { conversationId: "done" } }]);
    run("group:ungroup");
    expect(sent()).toEqual([{ type: "conversation.group.dissolve", payload: { groupId: LAUNCH.id } }]);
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
