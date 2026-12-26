import { describe, expect, it } from "vitest";

import {
  conversationGroupChangeHolds,
  conversationGroupChangeLabel,
  conversationGroupChangeSubject,
  conversationGroupMembers,
  conversationGroupMove,
  conversationGroupPlan,
  type ConversationGroupChange,
} from "../../src/renderer/src/utils/conversationGroupChanges";
import { conversationGroupChoices } from "../../src/renderer/src/components/sidebar/conversationGroupMenu";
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

function ids(conversations: readonly Conversation[]): string[] {
  return conversations.map(({ id }) => id);
}

describe("the chats in a group", () => {
  it("are every chat with the label, in group order, whatever state they are in", () => {
    const conversations = [
      member("third", 3, { archivedAt: STAMP }),
      chat("loose"),
      member("first", 1),
      member("other", 1, {}, AUTH),
      member("second", 2, { settledAt: STAMP }),
    ];

    expect(ids(conversationGroupMembers(conversations, LAUNCH.id))).toEqual(["first", "second", "third"]);
  });
});

describe("what a whole-group action reaches", () => {
  const members = [
    member("open", 1),
    member("pinned", 2, { pinnedAt: STAMP }),
    member("asleep", 3, { snoozedUntil: LATER }),
    member("working", 4, { status: "running" }),
    member("waiting", 5),
    member("done", 6, { settledAt: STAMP }),
    member("stored", 7, { archivedAt: STAMP }),
  ];
  const runs = [{ conversationId: "waiting", status: "waiting" }] as WorkspaceRun[];
  const plan = conversationGroupPlan(members, runs, NOW);

  it("settles and snoozes the open chats that are not working or waiting", () => {
    expect(ids(plan.settle)).toEqual(["open", "pinned", "asleep"]);
    expect(ids(plan.snooze)).toEqual(["open", "pinned", "asleep"]);
    expect(plan.open).toBe(true);
  });

  it("reopens the settled chats and wakes the snoozed ones, and leaves archived chats alone", () => {
    expect(ids(plan.reopen)).toEqual(["done"]);
    expect(ids(plan.unsnooze)).toEqual(["asleep"]);
    expect(ids(plan.members)).toContain("stored");
  });

  it("pins what is not pinned, and unpins only when every chat is pinned", () => {
    expect(plan.pin.pinned).toBe(true);
    expect(ids(plan.pin.targets)).toEqual(["open", "asleep", "working", "waiting", "done"]);

    const pinned = conversationGroupPlan([
      member("a", 1, { pinnedAt: STAMP }),
      member("b", 2, { pinnedAt: STAMP }),
      member("stored", 3, { archivedAt: STAMP }),
    ], [], NOW);
    expect(pinned.pin.pinned).toBe(false);
    expect(ids(pinned.pin.targets)).toEqual(["a", "b"]);
  });

  it("has nothing open in a group that is entirely settled", () => {
    const settled = conversationGroupPlan([member("done", 1, { settledAt: STAMP })], [], NOW);
    expect(settled.open).toBe(false);
    expect(settled.settle).toEqual([]);
    expect(ids(settled.reopen)).toEqual(["done"]);
  });
});

describe("the groups a chat can join", () => {
  it("lists other groups with an open chat and marks the ones that are snoozed", () => {
    const loose = chat("loose");
    const conversations = [
      loose,
      member("launch-open", 1),
      member("auth-asleep", 1, { snoozedUntil: LATER }, AUTH),
      member("auth-done", 2, { settledAt: STAMP }, AUTH),
      member("old", 1, { settledAt: STAMP }, { id: "group-old", name: "Old" }),
      member("woken", 1, { snoozedUntil: STAMP }, { id: "group-woken", name: "Woken" }),
    ];

    expect(conversationGroupChoices(conversations, loose, NOW)).toEqual([
      { ...AUTH, snoozed: true },
      { ...LAUNCH, snoozed: false },
      { id: "group-woken", name: "Woken", snoozed: false },
    ]);
    expect(conversationGroupChoices(conversations, conversations[1]!, NOW).map(({ id }) => id))
      .toEqual([AUTH.id, "group-woken"]);
  });
});

describe("moving a chat inside its group", () => {
  const first = member("first", 1);
  const done = member("done", 2, { settledAt: STAMP });
  const second = member("second", 3);
  const third = member("third", 4);
  const conversations = [first, done, second, third, chat("loose")];
  const move = (
    conversation: Conversation,
    step: -1 | 1,
    among?: readonly Conversation[],
    all: readonly Conversation[] = conversations,
  ) => conversationGroupMove({ conversations: all, runs: [], conversation, step, now: NOW, among });

  it("moves past the neighbour listed beside it, skipping chats listed elsewhere", () => {
    expect(move(second, -1)).toEqual({ beforeConversationId: "first" });
    expect(move(first, 1)).toEqual({ beforeConversationId: "third" });
    expect(move(second, 1)).toEqual({ beforeConversationId: null });
  });

  it("has nowhere to go at either end, alone in its section, or outside a group", () => {
    expect(move(first, -1)).toBeNull();
    expect(move(third, 1)).toBeNull();
    expect(move(done, -1)).toBeNull();
    expect(move(done, 1)).toBeNull();
    expect(move(chat("loose"), 1)).toBeNull();
  });

  it("counts a snoozed chat that needs an answer and a settled chat that is working among the open chats", () => {
    const asleep = member("asleep", 2, { snoozedUntil: LATER });
    const asking = member("asking", 3, { snoozedUntil: LATER, status: "needs-input" });
    const busy = member("busy", 4, { settledAt: STAMP, status: "running" });
    const all = [first, asleep, asking, busy, member("last", 5)];

    expect(move(asking, -1, undefined, all)).toEqual({ beforeConversationId: "first" });
    expect(move(asking, 1, undefined, all)).toEqual({ beforeConversationId: "last" });
    expect(move(busy, 1, undefined, all)).toEqual({ beforeConversationId: null });
    expect(move(asleep, -1, undefined, all)).toBeNull();
    expect(move(asleep, 1, undefined, all)).toBeNull();
  });

  it("steps among the chats a list shows when it shows only some of the group", () => {
    const shown = [first, third];

    expect(move(third, -1, shown)).toEqual({ beforeConversationId: "first" });
    expect(move(first, 1, shown)).toEqual({ beforeConversationId: null });
    expect(move(first, -1, shown)).toBeNull();
    expect(move(third, 1, shown)).toBeNull();
    expect(move(second, 1, shown)).toBeNull();
  });
});

describe("a group change that can be undone", () => {
  const a = member("a", 1);
  const b = member("b", 2);
  const changes: Array<{ change: ConversationGroupChange; applied: Partial<Conversation>; label: string }> = [
    { change: { kind: "settle", group: LAUNCH, members: [a, b] }, applied: { settledAt: STAMP }, label: "Settled group" },
    {
      change: { kind: "reopen", group: LAUNCH, members: [{ ...a, settledAt: STAMP }, { ...b, settledAt: STAMP }] },
      applied: { settledAt: null },
      label: "Reopened group",
    },
    {
      change: { kind: "snooze", group: LAUNCH, members: [a, b], until: LATER },
      applied: { snoozedUntil: "2026-12-30T10:00:00.000+01:00" },
      label: "Snoozed group",
    },
    { change: { kind: "pin", group: LAUNCH, members: [a, b], pinned: true }, applied: { pinnedAt: STAMP }, label: "Pinned group" },
    { change: { kind: "ungroup", group: LAUNCH, members: [a, b] }, applied: { group: null }, label: "Ungrouped" },
  ];

  it.each(changes)("$label holds once every chat shows it and not before", ({ change, applied, label }) => {
    const before = change.kind === "join" ? [] : change.members;
    const after = before.map((conversation) => ({ ...conversation, ...applied }));

    expect(conversationGroupChangeLabel(change)).toBe(label);
    expect(conversationGroupChangeSubject(change)).toBe("Launch");
    expect(conversationGroupChangeHolds(change, after)).toBe(true);
    expect(conversationGroupChangeHolds(change, [after[0]!, before[1]!])).toBe(false);
    expect(conversationGroupChangeHolds(change, [after[0]!])).toBe(false);
  });

  it("names an unpin, and a chat snoozed with the group it joined", () => {
    const loose = chat("Fix the login");
    const join: ConversationGroupChange = { kind: "join", conversation: loose, groupId: AUTH.id, until: LATER };

    expect(conversationGroupChangeLabel({ kind: "pin", group: LAUNCH, members: [a], pinned: false })).toBe("Unpinned group");
    expect(conversationGroupChangeLabel(join)).toBe("Snoozed with its group");
    expect(conversationGroupChangeSubject(join)).toBe("Fix the login");
    expect(conversationGroupChangeHolds(join, [{ ...loose, group: { ...AUTH, order: 2 }, snoozedUntil: LATER }])).toBe(true);
    expect(conversationGroupChangeHolds(join, [{ ...loose, group: { ...LAUNCH, order: 2 }, snoozedUntil: LATER }])).toBe(false);
    expect(conversationGroupChangeHolds(join, [{ ...loose, group: { ...AUTH, order: 2 } }])).toBe(false);
  });

  it("stops holding for a state change once a chat is archived, but not for an ungroup", () => {
    const stored = { ...a, archivedAt: STAMP };

    expect(conversationGroupChangeHolds(
      { kind: "settle", group: LAUNCH, members: [a] },
      [{ ...stored, settledAt: STAMP }],
    )).toBe(false);
    expect(conversationGroupChangeHolds(
      { kind: "ungroup", group: LAUNCH, members: [a] },
      [{ ...stored, group: null }],
    )).toBe(true);
  });
});
