// @inertia-test-suite portable
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { projectDetachedChatSnapshot } from "../../src/server/runtime/detached-chat-runtime-projection";
import {
  MAX_ARCHIVED_DELEGATED_CHILDREN,
  MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT,
} from "../../src/shared/archived-delegated-children";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { isListedConversation } from "../../src/shared/conversation-listing";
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
        latestTurn: { status: "completed", startedAt: turn.startedAt, completedAt: turn.completedAt }, referenced: true,
      }]);
      expect(snapshot.runs.some(({ conversationId }) => conversationId === childId)).toBe(true);
      expect(Object.keys(snapshot.archivedDelegatedChildren![0]!).sort()).toEqual(
        ["archivedAt", "createdAt", "delegatedFrom", "id", "latestTurn", "modelLabel", "projectId", "providerId", "referenced", "title"]);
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

  it("carries every referenced archived child past both bounds and keeps the snapshot parseable", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      const archive = archivedChildWriter(fixture);
      const referencedCount = MAX_ARCHIVED_DELEGATED_CHILDREN + 100;
      const referenced = Array.from({ length: referencedCount }, (_, index) => archive(fixture.parentId, `Referenced ${index}`, index));
      const unreferenced = Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT + 10 }, (_, index) =>
        archive(fixture.parentId, `Unreferenced ${index}`, referencedCount + index));
      const at = (index: number) => new Date(Date.UTC(2031, 0, 1) + index * 1_000).toISOString();
      const todo = fixture.database.prepare(`INSERT INTO todos (id, title, conversation_id, source_conversation_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`);
      const run = fixture.database.prepare(`INSERT INTO workspace_runs (id, kind, project_id, conversation_id, label, detail, status, port,
        started_at, finished_at) VALUES (?, 'agent', ?, ?, 'Child run', NULL, 'succeeded', NULL, ?, ?)`);
      for (let index = 0; index < 200; index += 1) {
        todo.run(randomUUID(), `Todo ${index}`, referenced[index * 2], referenced[index * 2 + 1], at(index), at(index));
        run.run(randomUUID(), projectId, referenced[400 + index], at(index), at(index));
      }
      const watcher = fixture.conversation("Watcher");
      const watched = archive(fixture.parentId, "Watched", 0);
      fixture.database.prepare(`INSERT INTO watcher_links (id, watcher_conversation_id, watched_conversation_id, project_id, preset,
        sharing_json, budgets_json, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'reviewer', '{}', '{}', 'watching', '2031-01-01T00:00:00.000Z', '2031-01-01T00:00:00.000Z')`)
        .run(randomUUID(), watcher, watched, projectId);
      const snapshot = store.shellSnapshot();
      const children = snapshot.archivedDelegatedChildren!;
      const marked = children.filter((child) => child.referenced).map(({ id }) => id);
      expect(new Set(marked)).toEqual(new Set([...referenced, watched]));
      const bounded = children.filter((child) => !child.referenced).map(({ id }) => id);
      expect(new Set(bounded)).toEqual(new Set(unreferenced.slice(-MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT)));
      expect(children).toHaveLength(referencedCount + 1 + MAX_ARCHIVED_DELEGATED_CHILDREN_PER_PARENT);
      expect(snapshot.runs.some(({ conversationId }) => conversationId === referenced[400])).toBe(true);
      expect(snapshot.watchers?.some(({ watchedConversationId }) => watchedConversationId === watched)).toBe(true);
      expect(snapshot.archivedConversationRefs?.map(({ id }) => id)).toEqual([]);
      expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: { ...snapshot, sync: SYNC } })).not.toThrow();
    } finally { fixture.close(); }
  });

  it("keeps a referenced archived child whose parent was deleted as an unlisted archived ref", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      const archive = archivedChildWriter(fixture);
      const parent = fixture.conversation("Disposable parent");
      const orphan = archive(parent, "Orphan with a run", 1);
      const forgotten = archive(parent, "Orphan without references", 2);
      fixture.database.prepare(`INSERT INTO workspace_runs (id, kind, project_id, conversation_id, label, detail, status, port,
        started_at, finished_at) VALUES (?, 'agent', ?, ?, 'Orphan run', NULL, 'succeeded', NULL, ?, ?)`)
        .run(randomUUID(), projectId, orphan, "2031-01-01T00:00:00.000Z", "2031-01-01T00:01:00.000Z");
      store.deleteConversation(parent);
      expect(fixture.database.prepare("SELECT parent_conversation_id FROM conversations WHERE id = ?").pluck().get(orphan)).toBeNull();
      const snapshot = store.shellSnapshot();
      expect(snapshot.runs.some(({ conversationId }) => conversationId === orphan)).toBe(true);
      expect(snapshot.archivedDelegatedChildren?.map(({ id }) => id)).toEqual([]);
      expect(snapshot.archivedConversationRefs).toEqual([{
        id: orphan, projectId, title: "Orphan with a run", providerId: store.conversation(orphan).providerId,
        archivedAt: store.conversation(orphan).archivedAt, relationshipToParent: "subagent",
      }]);
      expect(snapshot.archivedConversationRefs?.map(({ id }) => id)).not.toContain(forgotten);
      expect(snapshot.archivedConversationRefs!.filter(isListedConversation)).toEqual([]);
      expect(store.archivedConversations({}).conversations.map(({ id }) => id)).not.toContain(orphan);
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
      expect(parse([{ ...child, referenced: false }])).toThrow();
      expect(parse(Array.from({ length: MAX_ARCHIVED_DELEGATED_CHILDREN + 1 }, (_, index) =>
        ({ ...child, id: `child-${index}`, ...(index === 0 ? { referenced: true } : {}) })))).not.toThrow();
      const ref = { id: "child", projectId, title: "Child", providerId: "codex", archivedAt: "later" };
      const withRefs = (archivedConversationRefs: unknown, archivedDelegatedChildren: unknown = []) =>
        () => parseServerEvent({ type: "snapshot.updated", snapshot: { ...snapshot, archivedConversationRefs, archivedDelegatedChildren } });
      expect(withRefs([{ ...ref, relationshipToParent: "subagent" }])).not.toThrow();
      expect(withRefs([{ ...ref, relationshipToParent: "fork" }])).toThrow();
      expect(withRefs([ref], [child])).toThrow();
      expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: {
        ...snapshot, archivedDelegatedChildren: [child], activeConversationId: "child", activeProjectId: projectId,
      } })).toThrow();
    } finally { fixture.close(); }
  });
});
