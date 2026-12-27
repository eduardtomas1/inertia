import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clientCommandSchema, type ClientCommand, type Conversation } from "../../src/shared/contracts";
import { RuntimeStore } from "../../src/server/database";
import { createConversationSelectionCommandHandler } from "../../src/server/runtime/commands/conversation-selection-commands";
import { RuntimeRequestError } from "../../src/server/runtime-errors";
import {
  CONVERSATION_SELECTION_MAX,
  type ConversationSelectionChange,
  type ConversationSelectionRestore,
} from "../../src/shared/conversation-selection";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import { DEFAULT_WATCHER_BUDGETS, DEFAULT_WATCHER_SHARING } from "../../src/shared/watcher-policy";

const RELEASE = { id: "release", name: "Release" };
const LATER = { id: "later", name: "Later" };
const TOMORROW = "2999-01-01T09:00:00.000Z";
const NEXT_WEEK = "2999-01-08T09:00:00.000Z";

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function fixture(count: number) {
  const root = await mkdtemp(join(tmpdir(), "inertia-selection-"));
  await mkdir(join(root, "workspace"));
  const store = new RuntimeStore(join(root, "runtime.sqlite"), join(root, "workspace"));
  closers.push(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const project = store.createProject("Selection", join(root, "workspace"));
  const ids = Array.from({ length: count }, (_, index) => (
    store.createConversation(project.id, `Chat ${index + 1}`, { activate: false }).id
  ));
  const chat = (id: string): Conversation => store.snapshot().conversations.find((conversation) => conversation.id === id)!;
  const place = (id: string) => {
    const { pinnedAt, settledAt, markedUnreadAt, lastViewedAt, snoozedUntil, group } = chat(id);
    return {
      pinnedAt: pinnedAt ?? null,
      settledAt,
      markedUnreadAt: markedUnreadAt ?? null,
      lastViewedAt,
      snoozedUntil: snoozedUntil ?? null,
      group: group ?? null,
    };
  };
  const order = (groupId: string): string[] => ids
    .filter((id) => chat(id).group?.id === groupId)
    .sort((left, right) => chat(left).group!.order - chat(right).group!.order);
  const change = (conversationIds: readonly string[], value: ConversationSelectionChange, busy = (_id: string) => false) => (
    store.conversationSelection.change(conversationIds, value, busy)
  );
  const undo = (value: ConversationSelectionChange, write: Omit<ConversationSelectionRestore, "change">) => (
    store.conversationSelection.restore({ change: value, ...write })
  );
  return { store, project, ids, chat, place, order, change, undo };
}

describe("changing several chats together", () => {
  it("pins, settles, reopens and snoozes every chat and puts each back exactly", async () => {
    const { store, ids, place, change, undo } = await fixture(4);
    store.conversationGroups.set({ conversationId: ids[0]!, group: RELEASE });
    store.updateConversation(ids[1]!, { pinnedAt: "2026-12-01T09:00:00.000Z" });
    store.updateConversation(ids[2]!, { snoozedUntil: TOMORROW });
    const before = ids.map(place);
    const changes: ConversationSelectionChange[] = [
      { kind: "pin", pinned: true },
      { kind: "pin", pinned: false },
      { kind: "settle", settled: true },
      { kind: "snooze", until: NEXT_WEEK },
      { kind: "snooze", until: null },
    ];
    for (const value of changes) {
      const write = change(ids, value);
      expect(write.previous.length).toBeGreaterThan(0);
      expect(ids.map(place)).not.toEqual(before);
      undo(value, write);
      expect(ids.map(place)).toEqual(before);
    }

    change(ids, { kind: "settle", settled: true });
    const settled = ids.map(place);
    const reopened = change(ids, { kind: "settle", settled: false });
    expect(ids.map((id) => place(id).settledAt)).toEqual([null, null, null, null]);
    undo({ kind: "settle", settled: false }, reopened);
    expect(ids.map(place)).toEqual(settled);
  });

  it("reports only the chats it changed", async () => {
    const { store, ids, change } = await fixture(3);
    store.updateConversation(ids[1]!, { pinnedAt: "2026-12-01T09:00:00.000Z" });
    expect(change(ids, { kind: "pin", pinned: true }).previous.map(({ conversationId }) => conversationId))
      .toEqual([ids[0], ids[2]]);
    expect(change(ids, { kind: "pin", pinned: true }).previous).toEqual([]);
  });

  it("changes nothing when one chat is missing, archived, a sub-agent or busy", async () => {
    const { store, project, ids, place, change } = await fixture(3);
    const child = store.createConversation(project.id, "Sub-agent", {
      activate: false,
      lineage: { parentConversationId: ids[0]!, relationshipToParent: "subagent" },
    }).id;
    store.archiveConversation(ids[2]!, true);
    const before = ids.map(place);
    const pin: ConversationSelectionChange = { kind: "pin", pinned: true };
    for (const other of [randomUUID(), child, ids[2]!]) {
      expect(() => change([ids[0]!, other], pin)).toThrow("Nothing was changed.");
    }
    store.updateConversation(ids[1]!, { status: "running" });
    for (const value of [{ kind: "settle", settled: true }, { kind: "snooze", until: TOMORROW }] as const) {
      expect(() => change([ids[0]!, ids[1]!], value)).toThrow("working or waiting");
    }
    store.updateConversation(ids[1]!, { status: "idle" });
    expect(() => change([ids[0]!, ids[1]!], { kind: "settle", settled: true }, (id) => id === ids[1])).toThrow("working or waiting");
    expect(ids.map(place)).toEqual(before);
  });

  it("moves chats into a group in the order given and puts them back in their old places", async () => {
    const { store, ids, place, order, change, undo } = await fixture(6);
    for (const conversationId of ids.slice(0, 3)) store.conversationGroups.set({ conversationId, group: RELEASE });
    store.conversationGroups.set({ conversationId: ids[3]!, group: LATER });
    const before = ids.map(place);
    const join: ConversationSelectionChange = { kind: "group", group: RELEASE, anchor: { conversationId: ids[1]!, side: "before" } };
    const joined = change([ids[5]!, ids[3]!, ids[2]!], join);
    expect(order(RELEASE.id)).toEqual([ids[0], ids[5], ids[3], ids[2], ids[1]]);
    expect(order(LATER.id)).toEqual([]);
    undo(join, joined);
    expect(ids.map(place)).toEqual(before);

    const leave: ConversationSelectionChange = { kind: "group", group: null, anchor: null };
    const left = change(ids, leave);
    expect(left.previous.map(({ conversationId }) => conversationId)).toEqual(ids.slice(0, 4));
    undo(leave, left);
    expect(ids.map(place)).toEqual(before);
  });

  it("places chats right after a listed neighbour, ahead of members the list leaves out", async () => {
    const { store, ids, place, order, change, undo } = await fixture(5);
    for (const conversationId of ids) store.conversationGroups.set({ conversationId, group: RELEASE });
    const before = ids.map(place);
    const after = (conversationId: string): ConversationSelectionChange => (
      { kind: "group", group: RELEASE, anchor: { conversationId, side: "after" } }
    );
    const moved = change([ids[0]!, ids[1]!], after(ids[2]!));
    expect(order(RELEASE.id)).toEqual([ids[2], ids[0], ids[1], ids[3], ids[4]]);
    undo(after(ids[2]!), moved);
    expect(ids.map(place)).toEqual(before);
    change([ids[0]!, ids[3]!], after(ids[2]!));
    expect(order(RELEASE.id)).toEqual([ids[1], ids[2], ids[0], ids[3], ids[4]]);
    change([ids[0]!], after(ids[4]!));
    change([ids[1]!], after(randomUUID()));
    expect(order(RELEASE.id)).toEqual([ids[2], ids[3], ids[4], ids[0], ids[1]]);
  });

  it("puts neighbours back too when making room renumbered them", async () => {
    const { store, ids, place, order, change, undo } = await fixture(4);
    for (const conversationId of ids.slice(0, 2)) store.conversationGroups.set({ conversationId, group: RELEASE });
    const [first, second] = [ids[0]!, ids[1]!];
    store.conversationGroups.putBack(first, { ...RELEASE, order: 1 });
    store.conversationGroups.putBack(second, { ...RELEASE, order: 1 + Number.EPSILON });
    const before = ids.map(place);
    const join: ConversationSelectionChange = { kind: "group", group: RELEASE, anchor: { conversationId: second, side: "before" } };
    const joined = change([ids[2]!, ids[3]!], join);
    expect(order(RELEASE.id)).toEqual([first, ids[2], ids[3], second]);
    undo(join, joined);
    expect(ids.map(place)).toEqual(before);
  });

  it("snoozes every chat that joins a snoozed group and wakes them again on undo", async () => {
    const { store, ids, place, change, undo } = await fixture(5);
    for (const conversationId of ids.slice(0, 2)) store.conversationGroups.set({ conversationId, group: RELEASE });
    store.updateConversation(ids[0]!, { snoozedUntil: TOMORROW });
    store.updateConversation(ids[1]!, { snoozedUntil: NEXT_WEEK });
    store.updateConversation(ids[3]!, { status: "running" });
    store.updateConversation(ids[4]!, { snoozedUntil: TOMORROW });
    const before = ids.map(place);
    const join: ConversationSelectionChange = { kind: "group", group: RELEASE, anchor: null };
    const joined = change(ids.slice(2), join);
    expect(joined.snoozedWithGroup).toBe(NEXT_WEEK);
    expect(ids.map((id) => place(id).snoozedUntil)).toEqual([TOMORROW, NEXT_WEEK, NEXT_WEEK, null, NEXT_WEEK]);
    undo(join, joined);
    expect(ids.map(place)).toEqual(before);
  });

  it("refuses the whole move when one chat is watching another", async () => {
    const { store, project, ids, place, change } = await fixture(2);
    const { conversation: watcher } = store.watcherLinks.createWithConversation({
      link: {
        id: randomUUID(),
        watchedConversationId: ids[0]!,
        preset: "reviewer",
        instructions: "",
        sharing: { ...DEFAULT_WATCHER_SHARING },
        budgets: { ...DEFAULT_WATCHER_BUDGETS },
        privateConnect: "inherit",
      },
      conversation: {
        projectId: project.id,
        title: "Watcher",
        options: {
          modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "gpt-test", reasoningEffort: "high" }),
          interactionMode: "plan",
          accessMode: "supervised",
        },
      },
    }, "2026-12-01T09:00:00.000Z");
    expect(() => change([ids[1]!, watcher.id], { kind: "group", group: RELEASE, anchor: null }))
      .toThrow("A watcher stays with the chat it watches.");
    expect(place(ids[1]!).group).toBeNull();
  });

  it("leaves alone, on undo, chats that were moved, archived or deleted since", async () => {
    const { store, ids, place, change, undo } = await fixture(4);
    const join: ConversationSelectionChange = { kind: "group", group: RELEASE, anchor: null };
    const joined = change(ids, join);
    store.conversationGroups.set({ conversationId: ids[1]!, group: LATER });
    store.archiveConversation(ids[2]!, true);
    store.deleteConversation(ids[3]!);
    expect(undo(join, joined)).toEqual([ids[0]]);
    expect([place(ids[0]!).group, place(ids[1]!).group?.id]).toEqual([null, LATER.id]);
  });
});

describe("the selection commands", () => {
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";

  function command(type: string, payload: unknown): ClientCommand {
    return clientCommandSchema.parse({ type, requestId: randomUUID(), payload });
  }

  it("rejects empty, repeated and oversized selections and a place inside the selection", () => {
    const pin = { kind: "pin", pinned: true };
    for (const conversationIds of [[], [first, first], Array.from({ length: CONVERSATION_SELECTION_MAX + 1 }, () => randomUUID())]) {
      expect(() => command("conversation.selection.change", { conversationIds, change: pin })).toThrow();
    }
    expect(() => command("conversation.selection.change", {
      conversationIds: [first, second],
      change: { kind: "group", group: RELEASE, anchor: { conversationId: second, side: "before" } },
    })).toThrow();
    expect(() => command("conversation.selection.restore", { change: pin, snoozedWithGroup: null, previous: [] })).toThrow();
  });

  it("answers with one result and one broadcast, and explains a refusal", async () => {
    const { store, ids } = await fixture(2);
    const send = vi.fn();
    const broadcastSnapshot = vi.fn();
    const active = new Set<string>();
    const handler = createConversationSelectionCommandHandler({
      store,
      providerTerminalResumes: { isActive: (id) => active.has(id) },
      send,
      broadcastSnapshot,
    });
    const change = { kind: "settle", settled: true };
    const request = command("conversation.selection.change", { conversationIds: ids, change });
    active.add(ids[1]!);
    await expect(handler({} as never, request)).rejects.toThrow(RuntimeRequestError);
    expect(broadcastSnapshot).not.toHaveBeenCalled();

    active.clear();
    await expect(handler({} as never, request)).resolves.toBe("handled");
    expect(broadcastSnapshot).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    const { result } = send.mock.calls[0]![1];
    expect(result).toMatchObject({ kind: "conversation.selection.changed", change, snoozedWithGroup: null });
    expect(result.previous.map(({ conversationId }: { conversationId: string }) => conversationId)).toEqual(ids);

    const { kind: _kind, ...restore } = result;
    await expect(handler({} as never, command("conversation.selection.restore", restore))).resolves.toBe("mutation");
    expect(store.snapshot().conversations.filter(({ settledAt }) => settledAt !== null)).toEqual([]);
  });
});
