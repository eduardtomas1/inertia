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

describe("delegated completion delivery to a running parent", () => {
  it("steers each completion into the running parent turn as it arrives, naming its own task", async () => {
    const f = await createDelegationQueueFixture();
    try {
      const parentTurn = f.startParent();
      const children: Awaited<ReturnType<DelegationQueueFixture["delegate"]>>[] = [];
      for (const title of ["Opus", "Sol"]) children.push(await f.delegate(parentTurn, { title }));
      const steersBefore = f.provider.steerCalls.length;
      for (const [index, child] of children.entries()) {
        await f.completeChild(child.childTurn, `Result ${index + 1}.`);
        await vi.waitFor(() => expect(f.delegation.service.view(child.task.taskId).delivery.state).toBe("delivered"));
      }
      const steers = f.provider.steerCalls.slice(steersBefore);
      expect(steers).toHaveLength(2);
      expect(steers[0]).toContain("Result 1.");
      expect(steers[1]).toContain("Result 2.");
      expect(attributedMessages(f)).toEqual(children.map(({ task }) => ({ turn_id: parentTurn.id, task_ids: [task.taskId] })));
    } finally { await f.close(); }
  });

  it("sends completions that arrive during a running wake in the next wake, together", async () => {
    const f = await createDelegationQueueFixture();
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
