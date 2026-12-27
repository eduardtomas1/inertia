import { describe, expect, it } from "vitest";

import {
  conversationGroupMembers,
  conversationGroupPlan,
  conversationsListedWith,
} from "../../src/renderer/src/utils/conversationGroupPlan";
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
  it("are every chat with the label that is not archived, in group order", () => {
    const conversations = [
      member("stored", 0, { archivedAt: STAMP }),
      member("third", 3, { snoozedUntil: LATER }),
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
  ];
  const runs = [{ conversationId: "waiting", status: "waiting" }] as WorkspaceRun[];
  const plan = conversationGroupPlan(members, runs, NOW);

  it("settles and snoozes the open chats that are not working or waiting", () => {
    expect(ids(plan.settle)).toEqual(["open", "pinned", "asleep"]);
    expect(ids(plan.snooze)).toEqual(["open", "pinned", "asleep"]);
    expect(plan.open).toBe(true);
  });

  it("reopens the settled chats and wakes the snoozed ones", () => {
    expect(ids(plan.reopen)).toEqual(["done"]);
    expect(ids(plan.unsnooze)).toEqual(["asleep"]);
  });

  it("pins what is not pinned, and unpins only when every chat is pinned", () => {
    expect(plan.pin.pinned).toBe(true);
    expect(ids(plan.pin.targets)).toEqual(["open", "asleep", "working", "waiting", "done"]);

    const pinned = conversationGroupPlan([
      member("a", 1, { pinnedAt: STAMP }),
      member("b", 2, { pinnedAt: STAMP }),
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

    expect(conversationGroupChoices(conversations, [], undefined, NOW)).toEqual([
      { ...AUTH, snoozed: true },
      { ...LAUNCH, snoozed: false },
      { id: "group-woken", name: "Woken", snoozed: false },
    ]);
    expect(conversationGroupChoices(conversations, [], LAUNCH.id, NOW).map(({ id }) => id))
      .toEqual([AUTH.id, "group-woken"]);
  });
});

describe("the chats a chat is listed with", () => {
  const first = member("first", 1);
  const listedWith = (conversation: Conversation, all: readonly Conversation[]): string[] => (
    ids(conversationsListedWith(conversation, all, [], NOW))
  );

  it("are the members of its group in the same part of the list, in group order", () => {
    const done = member("done", 2, { settledAt: STAMP });
    const third = member("third", 4);
    const all = [third, first, done, member("stored", 3, { archivedAt: STAMP }), chat("loose")];

    expect(listedWith(first, all)).toEqual(["first", "third"]);
    expect(listedWith(done, all)).toEqual(["done"]);
    expect(listedWith(chat("loose"), all)).toEqual([]);
  });

  it("count a snoozed chat that needs an answer and a settled chat that is working among the open chats", () => {
    const asleep = member("asleep", 2, { snoozedUntil: LATER });
    const asking = member("asking", 3, { snoozedUntil: LATER, status: "needs-input" });
    const busy = member("busy", 4, { settledAt: STAMP, status: "running" });
    const all = [first, asleep, asking, busy];

    expect(listedWith(asking, all)).toEqual(["first", "asking", "busy"]);
    expect(listedWith(asleep, all)).toEqual(["asleep"]);
  });
});
