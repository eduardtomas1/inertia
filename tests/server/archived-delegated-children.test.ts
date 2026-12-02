// @inertia-test-suite portable
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { projectDetachedChatSnapshot } from "../../src/server/runtime/detached-chat-runtime-projection";
import {
  MAX_ARCHIVED_DELEGATED_CHILDREN,
  MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT,
} from "../../src/shared/archived-delegated-children";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

function archivedChildWriter(fixture: Awaited<ReturnType<typeof createDelegationFixture>>) {
  const store = fixture.runtime.store;
  const projectId = store.conversation(fixture.parentId).projectId;
  const insert = fixture.database.prepare(`INSERT INTO delegated_tasks (task_id, parent_conversation_id, source_turn_id,
    source_run_id, child_conversation_id, operation_id, kind, original_task_id, status, completion_wake, wake_armed,
    delivery_state, delivery_generation, result_turn_id, created_at, updated_at)
    VALUES (?, ?, NULL, 'source-run', ?, NULL, 'original', NULL, 'running', 'never', 0, NULL, NULL, NULL, ?, ?)`);
  const archive = fixture.database.prepare("UPDATE conversations SET archived_at = ? WHERE id = ?");
  return (parentId: string, title: string, minute: number): string => {
    const id = store.createConversation(projectId, title, {
      activate: false, lineage: { parentConversationId: parentId, relationshipToParent: "subagent" },
    }).id;
    const at = new Date(Date.UTC(2030, 0, 1) + minute * 60_000).toISOString();
    insert.run(createHash("sha256").update(randomUUID()).digest("hex"), parentId, id, at, at);
    archive.run(at, id);
    return id;
  };
}

const SYNC = { runtimeGeneration: "11111111-1111-4111-8111-111111111111", latestSequence: 0 };

describe("archived delegated children in the snapshot", () => {
  it("keeps an archived child listed for its parent's card with metadata only, and drops it on restore", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const source = fixture.queue(fixture.parentId, "Delegate");
      const { childId, childTurn, task } = fixture.delegate(source, { title: "Audit the sync code paths" });
      await fixture.finish(childTurn);
      fixture.delegation.finalizeIfReady(task.taskId);
      const plain = fixture.conversation("Plain chat");
      expect(store.shellSnapshot().archivedDelegatedChildren).toEqual([]);
      store.archiveConversation(childId, true);
      store.archiveConversation(plain, true);
      const snapshot = store.shellSnapshot();
      expect(snapshot.conversations.map(({ id }) => id)).not.toContain(childId);
      const turn = store.agentTurn(childTurn.id);
      expect(snapshot.archivedDelegatedChildren).toEqual([{
        id: childId, projectId: store.conversation(childId).projectId, title: store.conversation(childId).title,
        providerId: "codex", modelLabel: "gpt-test", createdAt: store.conversation(childId).createdAt,
        archivedAt: store.conversation(childId).archivedAt, delegatedFrom: { parentConversationId: fixture.parentId },
        latestTurn: { status: "completed", startedAt: turn.startedAt, completedAt: turn.completedAt },
      }]);
      expect(Object.keys(snapshot.archivedDelegatedChildren![0]!).sort()).toEqual(
        ["archivedAt", "createdAt", "delegatedFrom", "id", "latestTurn", "modelLabel", "projectId", "providerId", "title"]);
      expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: { ...snapshot, sync: SYNC } })).not.toThrow();
      expect(projectDetachedChatSnapshot(snapshot, fixture.parentId).archivedDelegatedChildren?.map(({ id }) => id)).toEqual([childId]);
      expect(projectDetachedChatSnapshot(snapshot, plain).archivedDelegatedChildren).toBeUndefined();
      store.archiveConversation(childId, false);
      const restored = store.shellSnapshot();
      expect(restored.archivedDelegatedChildren).toEqual([]);
      expect(restored.conversations.find(({ id }) => id === childId)?.delegatedFrom).toEqual({ parentConversationId: fixture.parentId });
    } finally { fixture.close(); }
  });

  it("leaves out the active archived child, which stays in conversations, and a child whose parent was deleted", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const { childId } = fixture.delegate(fixture.queue(fixture.parentId, "Delegate"));
      const parent = fixture.conversation("Disposable parent");
      const orphan = fixture.delegate(fixture.queue(parent, "Delegate"));
      store.archiveConversation(childId, true);
      store.archiveConversation(orphan.childId, true);
      store.selectConversation(childId);
      const active = store.shellSnapshot();
      expect(active.conversations.map(({ id }) => id)).toContain(childId);
      expect(active.archivedDelegatedChildren?.map(({ id }) => id)).toEqual([orphan.childId]);
      expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: { ...active, sync: SYNC } })).not.toThrow();
      store.selectConversation(fixture.parentId);
      store.deleteConversation(parent);
      expect(store.shellSnapshot().archivedDelegatedChildren?.map(({ id }) => id)).toEqual([childId]);
    } finally { fixture.close(); }
  });

  it("bounds archived children per parent, so an old child of a quiet parent survives a busy parent's newer ones", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      const archive = archivedChildWriter(fixture);
      const quiet = store.createConversation(projectId, "Quiet parent", { activate: false }).id;
      archive(quiet, "Quiet parent's only child", 0);
      for (let index = 1; index <= MAX_ARCHIVED_DELEGATED_CHILDREN; index += 1) archive(fixture.parentId, `Busy child ${index}`, index);
      const children = store.shellSnapshot().archivedDelegatedChildren!;
      expect(children.filter(({ delegatedFrom }) => delegatedFrom.parentConversationId === quiet).map(({ title }) => title))
        .toEqual(["Quiet parent's only child"]);
      const busy = children.filter(({ delegatedFrom }) => delegatedFrom.parentConversationId === fixture.parentId);
      expect(busy).toHaveLength(MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT);
      expect(busy[0]!.title).toBe(`Busy child ${MAX_ARCHIVED_DELEGATED_CHILDREN}`);
      expect(busy.at(-1)!.title).toBe(`Busy child ${MAX_ARCHIVED_DELEGATED_CHILDREN - MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 1}`);
      expect(children.at(-1)!.title).toBe("Quiet parent's only child");
      expect(projectDetachedChatSnapshot(store.shellSnapshot(), quiet).archivedDelegatedChildren?.map(({ title }) => title))
        .toEqual(["Quiet parent's only child"]);
    } finally { fixture.close(); }
  });

  it("keeps an archived child a recent run still names past the per-parent bound, so the snapshot stays coherent", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      const archive = archivedChildWriter(fixture);
      const ids = Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 1 }, (_, index) =>
        archive(fixture.parentId, `Busy child ${index + 1}`, index + 1));
      const oldest = ids[0]!;
      fixture.database.prepare(`INSERT INTO workspace_runs (id, kind, project_id, conversation_id, label, detail, status, port,
        started_at, finished_at) VALUES (?, 'agent', ?, ?, 'Old child run', NULL, 'succeeded', NULL, ?, ?)`)
        .run(randomUUID(), projectId, oldest, "2031-01-01T00:00:00.000Z", "2031-01-01T00:01:00.000Z");
      const snapshot = store.shellSnapshot();
      expect(snapshot.runs.some(({ conversationId }) => conversationId === oldest)).toBe(true);
      expect(snapshot.archivedConversationRefs?.map(({ id }) => id)).not.toContain(oldest);
      expect(snapshot.archivedDelegatedChildren).toHaveLength(MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 1);
      expect(snapshot.archivedDelegatedChildren!.at(-1)!.id).toBe(oldest);
      expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: { ...snapshot, sync: SYNC } })).not.toThrow();
    } finally { fixture.close(); }
  });

  it("keeps the whole list bounded and still gives every parent its newest archived children first", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      const archive = archivedChildWriter(fixture);
      const parentCount = Math.floor(MAX_ARCHIVED_DELEGATED_CHILDREN / MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT) + 1;
      const parents = Array.from({ length: parentCount }, (_, index) =>
        store.createConversation(projectId, `Parent ${index}`, { activate: false }).id);
      let minute = 0;
      for (const [index, parent] of parents.entries()) {
        for (let child = 0; child < MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT; child += 1) {
          archive(parent, `Parent ${index} child ${child}`, minute += 1);
        }
      }
      const children = store.shellSnapshot().archivedDelegatedChildren!;
      expect(children).toHaveLength(MAX_ARCHIVED_DELEGATED_CHILDREN);
      const perParent = new Map<string, string[]>();
      for (const child of children) {
        perParent.set(child.delegatedFrom.parentConversationId,
          [...perParent.get(child.delegatedFrom.parentConversationId) ?? [], child.title]);
      }
      expect([...perParent.keys()].sort()).toEqual([...parents].sort());
      for (const [index, parent] of parents.entries()) {
        const titles = perParent.get(parent)!;
        expect(titles[0]).toBe(`Parent ${index} child ${MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT - 1}`);
        expect(titles.length).toBeGreaterThanOrEqual(Math.floor(MAX_ARCHIVED_DELEGATED_CHILDREN / parentCount));
      }
    } finally { fixture.close(); }
  });

  it("rejects a malformed or oversized archived child list", async () => {
    const fixture = await createDelegationFixture();
    try {
      const snapshot = { ...fixture.runtime.store.shellSnapshot(), sync: SYNC };
      const projectId = snapshot.projects[0]!.id;
      const child = { id: "child", projectId, title: "Child", providerId: "codex", modelLabel: null, createdAt: "now",
        archivedAt: "later", delegatedFrom: { parentConversationId: fixture.parentId }, latestTurn: null };
      const parse = (archivedDelegatedChildren: unknown) =>
        () => parseServerEvent({ type: "snapshot.updated", snapshot: { ...snapshot, archivedDelegatedChildren } });
      expect(parse([child])).not.toThrow();
      expect(parse([{ ...child, delegatedFrom: { parentConversationId: "child" } }])).toThrow();
      expect(parse([{ ...child, latestTurn: { status: "sideways", startedAt: null, completedAt: null } }])).toThrow();
      expect(parse([child, child])).toThrow();
      expect(parse([{ ...child, id: fixture.parentId }])).toThrow();
      expect(parse(Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN + 1 }, (_, index) => ({ ...child, id: `child-${index}` })))).toThrow();
    } finally { fixture.close(); }
  });
});
