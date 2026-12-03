// @inertia-test-suite portable
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDelegationQueueFixture, type DelegationQueueFixture } from "../support/delegation-queue-fixture";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";

afterEach(cleanupTurnControllerTestDirectories);

function attributedMessages(f: DelegationQueueFixture): { turn_id: string; task_ids: string[] }[] {
  return (f.database.prepare(`SELECT turn_id, delegated_completion_json FROM messages
    WHERE conversation_id = ? AND delegated_completion_json IS NOT NULL ORDER BY created_at, id`).all(f.parentId) as
    { turn_id: string; delegated_completion_json: string }[])
    .map(({ turn_id, delegated_completion_json }) => ({ turn_id,
      task_ids: (JSON.parse(delegated_completion_json) as { taskIds: string[] }).taskIds }));
}

describe("delegated completion wake batching", () => {
  it("steers a burst of completions into the running parent as one message carrying every result", async () => {
    const f = await createDelegationQueueFixture({ steerCoalescing: { quietMs: 400, maxMs: 5_000 } });
    try {
      const parentTurn = f.startParent();
      const children: Awaited<ReturnType<DelegationQueueFixture["delegate"]>>[] = [];
      for (const title of ["Opus", "Sol", "Sonnet"]) children.push(await f.delegate(parentTurn, { title }));
      const steersBefore = f.provider.steerCalls.length;
      for (const [index, child] of children.entries()) await f.completeChild(child.childTurn, `Result ${index + 1}.`);

      const queued = f.store.queuedMessages.activeDelegatedDelivery(f.parentId);
      expect(queued).toMatchObject({ state: "waiting",
        delegatedCompletion: { generation: 1, taskIds: children.map(({ task }) => task.taskId) } });
      expect(f.provider.steerCalls).toHaveLength(steersBefore);

      await vi.waitFor(() => expect(children.map(({ task }) => f.delegation.service.view(task.taskId).delivery.state))
        .toEqual(["delivered", "delivered", "delivered"]), { timeout: 5_000 });
      const steers = f.provider.steerCalls.slice(steersBefore);
      expect(steers).toHaveLength(1);
      for (const text of ["Result 1.", "Result 2.", "Result 3."]) expect(steers[0]).toContain(text);
      expect(attributedMessages(f)).toEqual([{ turn_id: parentTurn.id, task_ids: children.map(({ task }) => task.taskId) }]);
      expect(f.store.queuedMessages.list(f.parentId)).toEqual([]);
    } finally { await f.close(); }
  });

  it("queues a held burst as one wake when the parent turn ends before the steer", async () => {
    const f = await createDelegationQueueFixture({ steerCoalescing: { quietMs: 60_000, maxMs: 60_000 } });
    try {
      const parentTurn = f.startParent();
      const first = await f.delegate(parentTurn, { title: "First" });
      const second = await f.delegate(parentTurn, { title: "Second" });
      await f.completeChild(first.childTurn, "First result.");
      await f.completeChild(second.childTurn, "Second result.");
      const steersBefore = f.provider.steerCalls.length;
      await f.finishActive();

      await vi.waitFor(() => expect(f.parentTurns()).toHaveLength(2));
      expect(f.provider.steerCalls).toHaveLength(steersBefore);
      expect(attributedMessages(f)).toEqual([{ turn_id: f.parentTurns()[1]!.id,
        task_ids: [first.task.taskId, second.task.taskId] }]);
    } finally { await f.close(); }
  });

  it("sends completions that arrive during a running wake in the next wake, together", async () => {
    const f = await createDelegationQueueFixture({ steerCoalescing: { quietMs: 400, maxMs: 5_000 } });
    try {
      const parentTurn = f.startParent();
      const [first, second, third] = [await f.delegate(parentTurn, { title: "A" }), await f.delegate(parentTurn, { title: "B" }),
        await f.delegate(parentTurn, { title: "C" })];
      await f.finishActive("completed", "Delegated three tasks.");

      await f.completeChild(first!.childTurn, "A result.");
      await vi.waitFor(() => expect(f.parentTurns()).toHaveLength(2));
      const firstWake = f.parentTurns()[1]!;
      const steersBefore = f.provider.steerCalls.length;
      await f.completeChild(second!.childTurn, "B result.");
      await f.completeChild(third!.childTurn, "C result.");
      expect(f.store.queuedMessages.activeDelegatedDelivery(f.parentId)).toBeNull();
      expect([second, third].map((entry) => f.delegation.service.view(entry!.task.taskId).delivery.state))
        .toEqual(["pending", "pending"]);

      await f.finishActive("completed", "Read A.");
      await vi.waitFor(() => expect(f.parentTurns()).toHaveLength(3));
      expect(f.provider.steerCalls).toHaveLength(steersBefore);
      expect(attributedMessages(f)).toEqual([
        { turn_id: firstWake.id, task_ids: [first!.task.taskId] },
        { turn_id: f.parentTurns()[2]!.id, task_ids: [second!.task.taskId, third!.task.taskId] },
      ]);
    } finally { await f.close(); }
  });
});
