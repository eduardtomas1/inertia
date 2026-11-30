import { describe, expect, it } from "vitest";

import { MAX_LISTED_ANCESTOR_HOPS, nearestListedConversationId } from "../../src/shared/conversation-ancestry";

type Shell = { id: string; delegatedFrom?: { parentConversationId: string } | null };

function shells(...entries: Shell[]): ReadonlyMap<string, Shell> {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

function child(id: string, parentConversationId: string): Shell {
  return { id, delegatedFrom: { parentConversationId } };
}

function chain(length: number): ReadonlyMap<string, Shell> {
  const entries: Shell[] = [{ id: "c0", delegatedFrom: null }];
  for (let index = 1; index <= length; index += 1) entries.push(child(`c${index}`, `c${index - 1}`));
  return shells(...entries);
}

describe("nearest listed conversation", () => {
  it("returns a listed conversation itself and passes unknown or empty ids through", () => {
    const map = shells({ id: "parent" }, { id: "plain", delegatedFrom: null });
    expect(nearestListedConversationId("parent", map)).toBe("parent");
    expect(nearestListedConversationId("plain", map)).toBe("plain");
    expect(nearestListedConversationId("draft", map)).toBe("draft");
    expect(nearestListedConversationId(null, map)).toBeNull();
  });

  it("climbs through delegated parents to the nearest listed ancestor", () => {
    const map = shells({ id: "root" }, child("child", "root"), child("grandchild", "child"));
    expect(nearestListedConversationId("child", map)).toBe("root");
    expect(nearestListedConversationId("grandchild", map)).toBe("root");
  });

  it("follows at most sixteen hops", () => {
    expect(MAX_LISTED_ANCESTOR_HOPS).toBe(16);
    expect(nearestListedConversationId("c16", chain(16))).toBe("c0");
    expect(nearestListedConversationId("c17", chain(17))).toBeNull();
  });

  it("resolves a cycle, a self-parent or a missing ancestor to no listed row", () => {
    expect(nearestListedConversationId("a", shells(child("a", "b"), child("b", "a")))).toBeNull();
    expect(nearestListedConversationId("a", shells(child("a", "a")))).toBeNull();
    expect(nearestListedConversationId("orphan", shells(child("orphan", "archived-parent")))).toBeNull();
  });
});
