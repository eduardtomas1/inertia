// @inertia-test-suite portable
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { createDelegationFixture } from "../support/delegation-fixture";
import { cleanupTurnControllerTestDirectories, createTurnControllerTestRuntime, flushTurnControllerTestPromises,
  type TurnControllerTestRuntime } from "../support/turn-controller-runtime";

afterEach(cleanupTurnControllerTestDirectories);

const TABLES = ["orchestration_v2_events", "orchestration_v2_entities", "orchestration_v2_effects", "orchestration_v2_receipts"];

function rowsFor(database: Database.Database, threadIds: readonly string[]): Record<string, number> {
  const marks = threadIds.map(() => "?").join(", ");
  return Object.fromEntries(TABLES.map((table) => [table,
    (database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE thread_id IN (${marks})`).get(...threadIds) as
      { count: number }).count]));
}

const none = Object.fromEntries(TABLES.map((table) => [table, 0]));

async function finish(runtime: TurnControllerTestRuntime, conversationId: string, label: string) {
  const queued = runtime.controller.queue({ conversationId, content: `${label} request` });
  runtime.controller.start(queued.turn.id);
  runtime.provider.resolve({ text: `${label} answer` });
  await flushTurnControllerTestPromises();
  return queued.turn;
}

describe("orchestration retention on delete", () => {
  it("removes a deleted chat's delegated task records and a rebuild does not bring them back", async () => {
    const f = await createDelegationFixture();
    try {
      const store = f.runtime.store;
      const source = f.queue(f.parentId, "Delegate the investigation");
      const { task, childId, childTurn } = f.delegate(source);
      await f.finish(source);
      await f.finish(childTurn, { text: "Found it." });
      f.delegation.onChildChanged(childId);
      const survivor = f.conversation("Unrelated chat");
      await f.finish(f.queue(survivor, "Keep me"), { text: "Kept." });
      expect(rowsFor(f.database, [f.parentId]).orchestration_v2_entities).toBeGreaterThan(0);
      expect(f.delegation.get(task.taskId)).not.toBeNull();
      const survivorRows = rowsFor(f.database, [survivor]);
      expect(survivorRows.orchestration_v2_events).toBeGreaterThan(0);

      store.deleteConversation(childId);
      store.deleteConversation(f.parentId);

      expect(rowsFor(f.database, [f.parentId, childId])).toEqual(none);
      expect(store.orchestration.events.verify()).toMatchObject({ valid: true });
      expect(store.orchestration.maintainProjections()).toMatchObject({ valid: true, rebuilt: false });
      f.delegation.rebuildProjections();
      expect(rowsFor(f.database, [f.parentId, childId])).toEqual(none);
      expect(f.delegation.get(task.taskId)).toBeNull();
      expect(rowsFor(f.database, [survivor])).toEqual(survivorRows);
      expect(store.orchestration.events.verify()).toMatchObject({ valid: true });
    } finally { f.close(); }
  });

  it("drops the source chat's merge-back records of a deleted fork so a rebuild still replays the source chat", async () => {
    const runtime = await createTurnControllerTestRuntime({}, { id: randomUUID });
    try {
      const store = runtime.store;
      const parent = store.conversation(runtime.conversationId);
      const first = await finish(runtime, parent.id, "parent-first");
      const input = { projectId: parent.projectId, sourceConversationId: parent.id, sourceTurnId: first.id, activate: false };
      const child = store.orchestration.forks.create(input, { actorId: "human", commandId: `fork-${first.id}`, command: { ...input } });
      await finish(runtime, child.id, "fork-one");
      const commandId = randomUUID();
      const merge = store.orchestration.mergeBacks.prepare(child.id, { actorId: "human", commandId,
        command: { type: "conversation.merge-back", requestId: commandId, payload: { forkConversationId: child.id } } }, null);
      await finish(runtime, parent.id, "parent-after");
      const database = (store as unknown as { database: Database.Database }).database;
      const mergeEvents = () => (database.prepare(`SELECT COUNT(*) AS count FROM orchestration_v2_events
        WHERE type LIKE 'merge-back.%'`).get() as { count: number }).count;
      expect(mergeEvents()).toBeGreaterThan(0);

      store.deleteConversation(child.id);

      expect(() => store.orchestration.events.rebuildProjections()).not.toThrow();
      expect(rowsFor(database, [child.id])).toEqual(none);
      expect(mergeEvents()).toBe(0);
      expect(store.orchestration.events.verify()).toMatchObject({ valid: true });
      expect(store.orchestration.mergeBacks.get(merge.mergeBackId)).toBeNull();
      expect(rowsFor(database, [parent.id]).orchestration_v2_events).toBeGreaterThan(0);
      await finish(runtime, parent.id, "parent-later");
    } finally { runtime.store.close(); }
  });
});
