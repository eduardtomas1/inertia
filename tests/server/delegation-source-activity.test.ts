// @inertia-test-suite portable
import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { conversationDelegationSchema, type DelegatedTaskView } from "../../src/shared/orchestration-delegation";
import { createDelegationManagerFixture, parsed, type DelegationManagerFixture } from "../support/delegation-manager-fixture";

const TASK = { task: "Say hi from another model.", title: "Say hi" };

function summaries(f: DelegationManagerFixture) {
  return conversationDelegationSchema.parse(f.store.conversationDetail(f.source.id)!.delegation).asParent!.tasks;
}

describe("delegated task source activity", () => {
  it("anchors each task to the parent's delegate tool activity through the provider's item id", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const claudeActivity = randomUUID();
      const codexActivity = randomUUID();
      f.turns.toolActivities.set(`${f.source.id}:${f.sourceTurn.id}:toolu_01Delegate`, claudeActivity);
      f.turns.toolActivities.set(`${f.source.id}:${f.sourceTurn.id}:call_codex_1`, codexActivity);

      const claude = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Claude call" },
        { toolCallId: "claude-mcp:number:7", providerItemId: "toolu_01Delegate" }));
      const codex = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Codex call" },
        { toolCallId: "call_codex_1" }));
      const unlinked = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Unlinked call" },
        { toolCallId: "mcp:number:3" }));

      expect(f.store.orchestration.delegation.get(claude.taskId)!.sourceActivityId).toBe(claudeActivity);
      expect(f.store.orchestration.delegation.get(unlinked.taskId)!.sourceActivityId).toBeUndefined();
      const byTask = new Map(summaries(f).map((summary) => [summary.taskId, summary]));
      expect(byTask.get(claude.taskId)).toMatchObject({ sourceTurnId: f.sourceTurn.id, sourceActivityId: claudeActivity });
      expect(byTask.get(codex.taskId)).toMatchObject({ sourceTurnId: f.sourceTurn.id, sourceActivityId: codexActivity });
      expect(byTask.get(unlinked.taskId)).toMatchObject({ sourceTurnId: f.sourceTurn.id, sourceActivityId: null });
      expect(byTask.get(claude.taskId)!.createdAt).toEqual(expect.any(String));
    } finally { await f.close(); }
  });
});
