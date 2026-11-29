import { describe, expect, it } from "vitest";

import type { DelegatedTaskView } from "../../src/shared/orchestration-delegation";
import { createDelegationManagerFixture, errorCode, parsed } from "../support/delegation-manager-fixture";

type Listed = { conversations: Array<{ conversationId: string; title: string; delegatedFrom?: { parentConversationId: string } }>; truncated: boolean };

describe("inertia_list_conversations and delegated agent chats", () => {
  it("lists top-level chats only, and delegated chats with their parent id when asked", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", {
        task: "Investigate the cache invalidation bug and report the root cause.", title: "Cache investigation",
      }));
      const delegated = f.database.prepare("SELECT child_conversation_id AS childConversationId FROM delegated_tasks WHERE task_id = ?")
        .get(view.taskId) as { childConversationId: string };
      expect(delegated.childConversationId).toEqual(expect.any(String));
      const created = await f.invoke("inertia_create_conversation", { title: "Release notes", prompt: "Draft the notes." });
      expect(created.success).toBe(true);
      const managedId = parsed<{ conversationId: string }>(created).conversationId;

      const listed = parsed<Listed>(await f.invoke("inertia_list_conversations", {}));
      const ids = listed.conversations.map(({ conversationId }) => conversationId);
      expect(ids).toEqual(expect.arrayContaining([f.source.id, managedId]));
      expect(ids).not.toContain(delegated.childConversationId);
      expect(listed.conversations.every((row) => row.delegatedFrom === undefined)).toBe(true);

      const all = parsed<Listed>(await f.invoke("inertia_list_conversations", { includeDelegated: true }));
      expect(all.conversations.map(({ conversationId }) => conversationId))
        .toEqual(expect.arrayContaining([f.source.id, managedId, delegated.childConversationId]));
      expect(all.conversations.find(({ conversationId }) => conversationId === delegated.childConversationId))
        .toMatchObject({ title: "Cache investigation", delegatedFrom: { parentConversationId: f.source.id } });
      expect(all.conversations.filter((row) => row.delegatedFrom !== undefined)).toHaveLength(1);

      const withoutDelegated = parsed<Listed>(await f.invoke("inertia_list_conversations", { includeDelegated: false }));
      expect(withoutDelegated.conversations.map(({ conversationId }) => conversationId)).toEqual(ids);
    } finally { await f.close(); }
  });

  it("counts truncation over listed chats only", async () => {
    const f = await createDelegationManagerFixture();
    try {
      await f.invoke("inertia_delegate_task", { task: "Probe the cache layer for stale entries.", title: "Cache probe" });
      const one = parsed<Listed>(await f.invoke("inertia_list_conversations", { limit: 1 }));
      expect(one.conversations.map(({ conversationId }) => conversationId)).toEqual([f.source.id]);
      expect(one.truncated).toBe(false);
      expect(parsed<Listed>(await f.invoke("inertia_list_conversations", { limit: 1, includeDelegated: true })).truncated).toBe(true);
    } finally { await f.close(); }
  });

  it("rejects a non-boolean includeDelegated", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const result = await f.invoke("inertia_list_conversations", { includeDelegated: "yes" });
      expect(result.success).toBe(false);
      expect(errorCode(result)).toBeDefined();
    } finally { await f.close(); }
  });
});
