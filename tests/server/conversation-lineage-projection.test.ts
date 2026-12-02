// @inertia-test-suite portable
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { createDelegationRuntime } from "../../src/server/runtime/delegation/delegation-runtime";
import type { AgentTurn, ConversationShell, RuntimeMutationEvent } from "../../src/shared/contracts";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { isListedConversation } from "../../src/shared/conversation-listing";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture, type DelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

function batchShell(fixture: DelegationFixture, conversationId: string): ConversationShell | undefined {
  return fixture.runtime.store.shellSnapshot().conversations.find(({ id }) => id === conversationId);
}

function lineage(fixture: DelegationFixture, conversationId: string) {
  const batch = batchShell(fixture, conversationId)?.delegatedFrom ?? null;
  const single = fixture.runtime.store.conversationShell(conversationId)?.delegatedFrom ?? null;
  expect(single).toEqual(batch);
  return batch;
}

function managedWithoutTask(fixture: DelegationFixture, source: AgentTurn, title: string): string {
  const childId = fixture.conversation(title);
  fixture.database.prepare(`INSERT INTO agent_managed_conversations (child_conversation_id, source_conversation_id,
    source_turn_id, source_run_id, root_conversation_id, source_harness_id, depth, created_at)
    VALUES (?, ?, ?, ?, ?, 'codex-app-server', 1, ?)`)
    .run(childId, fixture.parentId, source.id, source.runId, fixture.parentId, new Date().toISOString());
  const childTurn = fixture.queue(childId, "Work");
  fixture.operation(source, childId, "inertia_create_conversation", childTurn);
  return childId;
}

describe("delegated conversation lineage projection", () => {
  it("projects the delegating parent in batch and single shell reads only for delegated children", async () => {
    const fixture = await createDelegationFixture();
    try {
      const source = fixture.queue(fixture.parentId, "Delegate the investigation");
      const { childId } = fixture.delegate(source);
      const plain = fixture.conversation("Plain chat");
      const managed = managedWithoutTask(fixture, source, "Top-level managed chat");
      expect(lineage(fixture, childId)).toEqual({ parentConversationId: fixture.parentId });
      for (const id of [fixture.parentId, plain, managed]) {
        expect(lineage(fixture, id)).toBeNull();
        expect(isListedConversation(batchShell(fixture, id)!)).toBe(true);
      }
      expect(isListedConversation(batchShell(fixture, childId)!)).toBe(false);
      expect(fixture.runtime.store.shellSnapshot().conversations.map(({ id }) => id))
        .toEqual(expect.arrayContaining([fixture.parentId, childId, plain, managed]));
      expect(fixture.runtime.store.projectConversations(batchShell(fixture, childId)!.projectId).find(({ id }) => id === childId)
        ?.delegatedFrom).toEqual({ parentConversationId: fixture.parentId });
    } finally { fixture.close(); }
  });

  it("keeps a delegated child unlisted when its operation fails, is interrupted, or recovers on restart", async () => {
    const fixture = await createDelegationFixture();
    try {
      const source = fixture.queue(fixture.parentId, "Delegate");
      for (const status of ["failed", "interrupted"] as const) {
        const childId = fixture.conversation(`Subagent after ${status}`, {
          lineage: { parentConversationId: fixture.parentId, relationshipToParent: "subagent" },
        });
        const childTurn = fixture.queue(childId, "Work");
        const operationId = fixture.operation(source, childId, "inertia_delegate_task", childTurn);
        expect(isListedConversation(batchShell(fixture, childId)!)).toBe(false);
        fixture.database.prepare("UPDATE agent_thread_operations SET status = ? WHERE id = ?").run(status, operationId);
        expect(lineage(fixture, childId)).toEqual({ parentConversationId: fixture.parentId });
        expect(batchShell(fixture, childId)?.relationshipToParent).toBe("subagent");
        expect(isListedConversation(batchShell(fixture, childId)!)).toBe(false);
      }
      const restartChildId = fixture.conversation("Subagent across restart", {
        lineage: { parentConversationId: fixture.parentId, relationshipToParent: "subagent" },
      });
      const restartTurn = fixture.queue(restartChildId, "Work");
      fixture.operation(source, restartChildId, "inertia_delegate_task", restartTurn);
      fixture.runtime.store.agentThreadManagement.recoverInterrupted();
      expect(lineage(fixture, restartChildId)).toEqual({ parentConversationId: fixture.parentId });
      expect(isListedConversation(batchShell(fixture, restartChildId)!)).toBe(false);
    } finally { fixture.close(); }
  });

  it("keeps the original task's parent when a follow-up or a stray older row exists", async () => {
    const fixture = await createDelegationFixture();
    try {
      const source = fixture.queue(fixture.parentId, "Delegate");
      const { task, childId, childTurn } = fixture.delegate(source);
      await fixture.finish(childTurn);
      fixture.delegation.finalizeIfReady(task.taskId);
      fixture.followUp(task, source);
      const other = fixture.conversation("Other parent");
      const otherTurn = fixture.queue(other, "Other source");
      fixture.database.prepare(`INSERT INTO delegated_tasks (task_id, parent_conversation_id, source_turn_id, source_run_id,
        child_conversation_id, operation_id, kind, original_task_id, status, completion_wake, wake_armed, delivery_state,
        delivery_generation, result_turn_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, NULL, 'follow-up', ?, 'running', 'always', 1, NULL, NULL, NULL, ?, ?)`)
        .run(createHash("sha256").update(randomUUID()).digest("hex"), other, otherTurn.id, otherTurn.runId, childId,
          task.taskId, "2000-01-01T00:00:00.000Z", "2000-01-01T00:00:00.000Z");
      expect(fixture.database.prepare("SELECT COUNT(*) AS count FROM delegated_tasks WHERE child_conversation_id = ?")
        .get(childId)).toEqual({ count: 3 });
      expect(lineage(fixture, childId)).toEqual({ parentConversationId: fixture.parentId });
    } finally { fixture.close(); }
  });

  it("keeps a child unlisted when its parent is archived and stays unlisted as an orphan if the parent row is deleted directly", async () => {
    const fixture = await createDelegationFixture();
    try {
      const parent = fixture.conversation("Disposable parent");
      const source = fixture.queue(parent, "Delegate");
      const { childId } = fixture.delegate(source);
      expect(lineage(fixture, childId)).toEqual({ parentConversationId: parent });
      fixture.runtime.store.archiveConversation(parent, true);
      expect(lineage(fixture, childId)).toEqual({ parentConversationId: parent });
      fixture.runtime.store.archiveConversation(parent, false);
      fixture.runtime.store.deleteConversation(parent);
      const orphanShell = batchShell(fixture, childId)!;
      expect(orphanShell).not.toBeNull();
      expect(orphanShell.relationshipToParent).toBe("subagent");
      expect(lineage(fixture, childId)).toBeNull();
      expect(isListedConversation(orphanShell)).toBe(false);
    } finally { fixture.close(); }
  });

  it("hides the child from the very first shell event before any delegated_tasks row exists", async () => {
    const fixture = await createDelegationFixture();
    const published: (ConversationShell | null)[] = [];
    const events: RuntimeMutationEvent[] = [];
    const delegation = createDelegationRuntime({
      store: fixture.runtime.store, turns: fixture.runtime.controller,
      pendingApprovals: new Map(), pendingInputs: new Map(), queue: () => undefined,
      broadcast: (event) => { events.push(event); },
      broadcastConversationShell: (conversationId) => {
        published.push(fixture.runtime.store.conversationShell(conversationId));
      },
    });
    try {
      const source = fixture.queue(fixture.parentId, "Delegate");
      const childId = fixture.conversation("Created before its task", {
        lineage: { parentConversationId: fixture.parentId, relationshipToParent: "subagent" },
      });
      const initialShell = fixture.runtime.store.conversationShell(childId)!;
      expect(initialShell.relationshipToParent).toBe("subagent");
      expect(initialShell.delegatedFrom).toEqual({ parentConversationId: fixture.parentId });
      expect(isListedConversation(initialShell)).toBe(false);
      expect(parseServerEvent({ type: "conversation.shell.updated", conversation: initialShell, runs: [] })).toMatchObject({
        conversation: {
          id: childId,
          relationshipToParent: "subagent",
          delegatedFrom: { parentConversationId: fixture.parentId },
        },
      });
      fixture.database.prepare(`INSERT INTO agent_managed_conversations (child_conversation_id, source_conversation_id,
        source_turn_id, source_run_id, root_conversation_id, source_harness_id, depth, created_at)
        VALUES (?, ?, ?, ?, ?, 'codex-app-server', 1, ?)`)
        .run(childId, fixture.parentId, source.id, source.runId, fixture.parentId, new Date().toISOString());
      const childTurn = fixture.queue(childId, "Work");
      const operationId = fixture.operation(source, childId, "inertia_delegate_task", childTurn);
      expect(lineage(fixture, childId)).toEqual({ parentConversationId: fixture.parentId });
      expect(isListedConversation(batchShell(fixture, childId)!)).toBe(false);
      await delegation.service.create({ operationId, kind: "original", originalTaskId: null,
        parentConversationId: fixture.parentId, sourceTurnId: source.id, sourceRunId: source.runId,
        childConversationId: childId, firstChildTurnId: childTurn.id, firstChildRunId: childTurn.runId,
        title: "Investigate", role: null,
        route: { providerId: "codex", harnessId: "codex-app-server", modelId: "gpt-test", reasoningEffort: "high" },
        accessMode: "supervised", interactionMode: "build", workspace: "project", completionWake: "always" });
      expect(published.map((shell) => [shell?.id, shell?.delegatedFrom, shell?.relationshipToParent])).toEqual([
        [childId, { parentConversationId: fixture.parentId }, "subagent"],
      ]);
      expect(events.filter(({ type }) => type === "conversation.detail.invalidated")).toHaveLength(2);
    } finally {
      delegation.dispose();
      fixture.close();
    }
  });

  it("never makes a delegated child the active chat when a project is picked or the active chat is archived", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const source = fixture.queue(fixture.parentId, "Delegate");
      const { childId } = fixture.delegate(source);
      const plain = fixture.conversation("Plain chat");
      const touch = (id: string, at: string) => fixture.database.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(at, id);
      touch(fixture.parentId, "2026-01-01T00:00:00.000Z");
      touch(plain, "2026-01-02T00:00:00.000Z");
      touch(childId, "2026-01-03T00:00:00.000Z");
      const projectId = store.conversation(fixture.parentId).projectId;
      store.selectProject(projectId);
      expect(store.shellSnapshot().activeConversationId).toBe(plain);
      store.archiveConversation(plain, true);
      expect(store.shellSnapshot().activeConversationId).toBe(fixture.parentId);
    } finally { fixture.close(); }
  });

  it("validates the lineage field on shell events", async () => {
    const fixture = await createDelegationFixture();
    try {
      const source = fixture.queue(fixture.parentId, "Delegate");
      const { childId } = fixture.delegate(source);
      const conversation = { ...fixture.runtime.store.conversationShell(childId)! };
      const event = (shell: unknown) => ({ type: "conversation.shell.updated", conversation: shell, runs: [] });
      expect(parseServerEvent(event(conversation))).toMatchObject({
        conversation: { delegatedFrom: { parentConversationId: fixture.parentId } },
      });
      expect(() => parseServerEvent(event({ ...conversation, delegatedFrom: null }))).not.toThrow();
      expect(() => parseServerEvent(event({ ...conversation, delegatedFrom: { parentConversationId: 7 } }))).toThrow();
      expect(() => parseServerEvent(event({ ...conversation, delegatedFrom: "parent" }))).toThrow();
      expect(() => parseServerEvent(event({ ...conversation, delegatedFrom: { parentConversationId: "" } }))).toThrow();
      expect(() => parseServerEvent(event({ ...conversation, delegatedFrom: { parentConversationId: childId } }))).toThrow();
      expect(() => parseServerEvent(event({ ...conversation, pendingUserInput: true }))).not.toThrow();
      expect(() => parseServerEvent(event({ ...conversation, pendingUserInput: "yes" }))).toThrow();
    } finally { fixture.close(); }
  });
});
