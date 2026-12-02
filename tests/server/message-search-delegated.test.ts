// @inertia-test-suite portable
import { afterEach, describe, expect, it } from "vitest";

import { searchMessages } from "../../src/server/persistence/message-search";
import { isListedConversation } from "../../src/shared/conversation-listing";
import { MESSAGE_SEARCH_LIMIT } from "../../src/shared/message-search";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

function at(minute: number): string {
  return new Date(Date.UTC(2026, 10, 29, 9, minute)).toISOString();
}

describe("message search eligibility for delegated children", () => {
  it("fills every page with listed chats and never returns a hit inside a delegated child", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const source = fixture.queue(fixture.parentId, "Delegate the cache probe");
      const { childId } = fixture.delegate(source);
      const managed = fixture.conversation("Top-level managed chat");
      for (let index = 0; index < 30; index += 1) {
        store.createMessage(childId, `child needle ${index}`, "user", [], null, at(40 + index));
      }
      for (let index = 0; index < 12; index += 1) {
        store.createMessage(fixture.parentId, `parent needle ${index}`, "user", [], null, at(index));
        store.createMessage(managed, `managed needle ${index}`, "user", [], null, at(20 + index));
      }
      while (store.indexMessageSearchBatch(1_000).remaining) continue;

      const first = searchMessages(fixture.database, "needle");
      expect(first.hits).toHaveLength(MESSAGE_SEARCH_LIMIT);
      expect(first.hasMore).toBe(true);
      expect(first.hits.some(({ conversationId }) => conversationId === childId)).toBe(false);
      const second = searchMessages(fixture.database, "needle", { continuation: first.continuation });
      expect(second.hits).toHaveLength(24 - MESSAGE_SEARCH_LIMIT);
      expect(second.hasMore).toBe(false);
      const all = [...first.hits, ...second.hits];
      expect(all.some(({ conversationId }) => conversationId === childId)).toBe(false);
      expect(new Set(all.map(({ conversationId }) => conversationId))).toEqual(new Set([fixture.parentId, managed]));
      expect(searchMessages(fixture.database, "child needle").hits).toEqual([]);
      const childMessage = store.createMessage(childId, "child target", "user", [], null, at(90));
      const plainMessage = store.createMessage(managed, "managed target", "user", [], null, at(91));
      expect(store.messageSearchTarget(childMessage.id)).toBeNull();
      expect(store.messageSearchTarget(plainMessage.id)).toMatchObject({ conversationId: managed, messageId: plainMessage.id });
    } finally { fixture.close(); }
  });

  it("never re-lists a child whose parent is deleted, and its messages leave search with the orphan sweep", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const parent = fixture.conversation("Disposable parent");
      const { childId } = fixture.delegate(fixture.queue(parent, "Delegate"));
      const listed = fixture.conversation("Listed chat");
      store.createMessage(childId, "orphaned needle", "user", [], null, at(1));
      store.createMessage(listed, "orphaned needle", "user", [], null, at(2));
      while (store.indexMessageSearchBatch(1_000).remaining) continue;
      const hitConversations = () => searchMessages(fixture.database, "orphaned needle").hits.map(({ conversationId }) => conversationId);
      expect(hitConversations()).toEqual([listed]);
      store.deleteConversation(parent);
      expect(store.orphanedSubagentIds()).toEqual([childId]);
      expect(isListedConversation(store.conversationShell(childId)!)).toBe(false);
      while (store.indexMessageSearchBatch(1_000).remaining) continue;
      expect(hitConversations()).toEqual([listed]);
      store.deleteConversation(childId);
      expect(store.conversationIds()).not.toContain(childId);
      expect(fixture.database.prepare("SELECT COUNT(*) FROM messages WHERE conversation_id = ?").pluck().get(childId)).toBe(0);
      while (store.indexMessageSearchBatch(1_000).remaining) continue;
      expect(hitConversations()).toEqual([listed]);
    } finally { fixture.close(); }
  });
});
