import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import type { AgentInputRequest, Conversation, ProviderInfo } from "../../src/shared/contracts";
import { providerNativeBackendProfile, providerNativeModelSelection } from "../../src/shared/model-routing";
import type { DelegatedTaskView } from "../../src/shared/orchestration-delegation";
import type { AgentApprovalDecision } from "../../src/server/provider/interactions";
import { queuedIntentDigest } from "../../src/server/persistence/queued-message-repository";
import { listModelRoutes, resolveRouteSelection } from "../../src/server/runtime/agent-model-routes";
import { requestAgentStop, stopAgentCommand } from "../../src/server/runtime/commands/agent-stop-command";
import { ChildQuestionWakeCoordinator } from "../../src/server/runtime/delegation/child-question-wake";
import { TASK_NEEDS_USER_NEXT } from "../../src/server/runtime/delegation/task-view";
import { defaultTurnScheduler } from "../../src/server/runtime/turns/turn-controller-support";
import type { ActiveTurn, TurnControllerHooks } from "../../src/server/runtime/turns/turn-controller-types";
import { TurnProviderEventProjector } from "../../src/server/runtime/turns/turn-provider-event-projector";
import { createDelegationManagerFixture, errorCode, parsed, settleTurnRow } from "../support/delegation-manager-fixture";

const TASK = { task: "Audit the orchestration lifecycle and summarize findings.", title: "Lifecycle audit" };

function makeQuestion(
  conversationId: string,
  turnId: string,
  runId: string,
  overrides: Partial<AgentInputRequest> = {},
): AgentInputRequest {
  return {
    id: randomUUID(),
    providerId: "codex",
    conversationId,
    runId,
    turnId,
    questions: [{
      id: "q1",
      header: "Target",
      question: "Which branch should I check?",
      isOther: false,
      isSecret: false,
      allowMultiple: false,
      options: [],
    }],
    autoResolutionMs: null,
    ...overrides,
  };
}

describe("WS-C orchestration lifecycle parity", () => {
  it("C1: upgrades settled_only wake to always on wait abort and wakes the parent when the child finishes", async () => {
    const f = await createDelegationManagerFixture({ pollMs: 60_000 });
    try {
      const abort = new AbortController();
      const waiting = f.invoke(
        "inertia_delegate_task",
        { ...TASK, mode: "wait", wake: "settled_only", timeoutMs: 30_000 },
        { signal: abort.signal },
      );
      await vi.waitFor(() => expect(f.service.signals.size).toBe(1));
      const dispatched = f.store.agentThreadManagement.runsDispatchedByTurn(f.source.id, f.sourceTurn.id)[0]!;
      const taskId = f.store.orchestration.delegation.reads.taskIds(
        "parent_conversation_id = ? AND child_conversation_id = ?",
        f.source.id,
        dispatched.conversationId,
      )[0]!;

      abort.abort();
      expect(errorCode(await waiting)).toBe("call_cancelled");
      expect(f.service.view(taskId)).toMatchObject({
        status: "running",
        completionWake: "always",
        wakeArmed: true,
      });

      f.offers.splice(0);
      await f.settle(dispatched.turnId, "completed", "Audit finished after abort.");
      expect(f.service.view(taskId)).toMatchObject({
        status: "completed",
        delivery: { state: "claimed" },
      });
      expect(f.store.queuedMessages.activeDelegatedDelivery(f.source.id)?.delegatedCompletion?.taskIds).toContain(taskId);
      expect(f.offers).toContain(f.source.id);
    } finally {
      await f.close();
    }
  });

  it("C2: suppresses child-question wake while the parent waits on the task, then catches up once when parent settles", async () => {
    const f = await createDelegationManagerFixture({ pollMs: 60_000 });
    try {
      const coordinator = new ChildQuestionWakeCoordinator({
        store: f.store,
        turns: f.turns as never,
        pendingInputs: f.inputs,
        automaticWakes: () => true,
      });
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, wake: "settled_only" }));
      const childTurn = f.store.agentTurn(view.firstTurnId);
      const request = makeQuestion(view.conversationId, childTurn.id, childTurn.runId);
      const abort = new AbortController();
      const waiting = f.service.wait({ conversationId: f.source.id, turnId: f.sourceTurn.id }, view.taskId, 30_000, abort.signal);
      await vi.waitFor(() => expect(f.service.signals.size).toBe(1));
      f.inputs.set(request.id, request);

      const skipped = await coordinator.onChildQuestion(request);
      expect(skipped).toEqual({ kind: "skipped", reason: "parent-waiting" });
      expect(coordinator.hasWoken(view.conversationId, request.id)).toBe(false);
      expect(f.turns.steers).toHaveLength(0);
      abort.abort();
      await expect(waiting).rejects.toThrow();

      f.active.delete(f.source.id);
      settleTurnRow(f.store, f.database, f.sourceTurn.id, "completed", "Done for now.");
      await f.service.onTurnSettled(f.store.agentTurn(f.sourceTurn.id));

      expect(coordinator.hasWoken(view.conversationId, request.id)).toBe(true);
      const queued = f.store.orchestration.queue.listActive(f.source.id);
      expect(queued).toHaveLength(1);
      expect(queued[0]!.attribution).toEqual({
        childQuestionWake: {
          childConversationId: view.conversationId,
          childRunId: childTurn.runId,
          requestId: request.id,
        },
      });

      const repeat = await coordinator.onParentTurnSettled(f.source.id);
      expect(repeat).toEqual([{ kind: "skipped", reason: "duplicate" }]);
      expect(f.store.orchestration.queue.listActive(f.source.id)).toHaveLength(1);
    } finally {
      await f.close();
    }
  });

  it("C2: differentiates next guidance for agent-answerable questions vs approvals and user-only questions", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const childTurn = f.store.agentTurn(view.firstTurnId);

      const answerable = makeQuestion(view.conversationId, childTurn.id, childTurn.runId);
      f.inputs.set(answerable.id, answerable);
      const questionView = f.service.view(view.taskId);
      expect(questionView.needsAction).toEqual({
        kind: "question",
        turnId: childTurn.id,
        requestId: answerable.id,
        agentAnswerable: true,
      });
      expect(questionView.next).toBe(
        `The agent asked a question. Answer it with inertia_answer_question (requestId ${answerable.id}) if you can; otherwise ask the user to answer in that chat.`,
      );

      f.inputs.clear();
      const secretQuestion = makeQuestion(view.conversationId, childTurn.id, childTurn.runId, {
        questions: [{
          id: "q-secret",
          header: "Secret",
          question: "Enter API key",
          isOther: false,
          isSecret: true,
          allowMultiple: false,
          options: [],
        }],
      });
      f.inputs.set(secretQuestion.id, secretQuestion);
      const secretView = f.service.view(view.taskId);
      expect(secretView.needsAction).toEqual({
        kind: "question",
        turnId: childTurn.id,
        requestId: secretQuestion.id,
        agentAnswerable: false,
      });
      expect(secretView.next).toBe(TASK_NEEDS_USER_NEXT);

      f.inputs.clear();
      const approvalId = randomUUID();
      f.approvals.set(approvalId, {
        id: approvalId,
        providerId: "codex",
        conversationId: view.conversationId,
        runId: childTurn.runId,
        turnId: childTurn.id,
        kind: "command",
        title: "Run deploy",
        detail: null,
        command: "deploy",
        cwd: null,
        reason: null,
        networkScope: null,
      } as never);
      const approvalView = f.service.view(view.taskId);
      expect(approvalView.needsAction).toEqual({
        kind: "approval",
        turnId: childTurn.id,
        requestId: approvalId,
        agentAnswerable: false,
      });
      expect(approvalView.next).toBe(TASK_NEEDS_USER_NEXT);
    } finally {
      await f.close();
    }
  });

  it("C3: coerces racing completed turn to cancelled, finalizes orphan cancel, and preserves cancel metadata on rebuildProjections", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const racing = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const racingTurn = f.store.agentTurn(racing.firstTurnId);
      vi.spyOn(f.turns, "cancelExact").mockImplementationOnce((conversationId, identity) => {
        if (f.active.get(conversationId)?.turnId !== identity.turnId) return false;
        f.active.delete(conversationId);
        f.turns.stopped.push(identity.turnId);
        settleTurnRow(f.store, f.database, identity.turnId, "completed", "Finished right as cancel hit.");
        return true;
      });
      await f.invoke("inertia_cancel_task", { taskId: racing.taskId });
      await f.drain();

      expect(f.service.view(racing.taskId)).toMatchObject({
        status: "cancelled",
        delivery: { state: "disposed" },
      });
      const indexedBefore = f.database
        .prepare("SELECT cancel_requested_run_id, cancel_requested_at FROM delegated_tasks WHERE task_id = ?")
        .get(racing.taskId) as { cancel_requested_run_id: string | null; cancel_requested_at: string | null };
      expect(indexedBefore.cancel_requested_run_id).toBe(racingTurn.runId);
      expect(indexedBefore.cancel_requested_at).toBeTruthy();

      f.store.orchestration.delegation.rebuildProjections();
      const indexedAfter = f.database
        .prepare("SELECT cancel_requested_run_id, cancel_requested_at FROM delegated_tasks WHERE task_id = ?")
        .get(racing.taskId) as { cancel_requested_run_id: string | null; cancel_requested_at: string | null };
      expect(indexedAfter).toEqual(indexedBefore);

      const orphan = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Orphan task" }));
      f.active.delete(orphan.conversationId);
      f.database.prepare("DELETE FROM agent_turns WHERE id = ?").run(orphan.firstTurnId);
      const cancelOrphan = await f.invoke("inertia_cancel_task", { taskId: orphan.taskId });
      expect(cancelOrphan.success).toBe(true);
      expect(f.service.view(orphan.taskId)).toMatchObject({
        status: "cancelled",
        workState: "result_available",
        delivery: { state: "disposed" },
      });
    } finally {
      await f.close();
    }
  });

  it("C3: cancels nested tasks recursively with no depth cap (4+ levels deep)", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const level1 = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Level 1" }));
      const chain: DelegatedTaskView[] = [level1];
      let parentId = level1.conversationId;
      let parentTurn = f.store.agentTurn(level1.firstTurnId);

      for (let depth = 2; depth <= 5; depth += 1) {
        const parent = f.store.conversation(parentId);
        const child = f.store.createConversation(parent.projectId, `Level ${depth}`, {
          providerId: parent.providerId,
          modelSelection: parent.modelSelection,
          interactionMode: parent.interactionMode,
          accessMode: parent.accessMode,
          lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
        });
        const operationId = depth.toString(16).padStart(64, "0");
        const now = new Date().toISOString();
        const childTurn = f.beginTurn(child.id, `Work at level ${depth}`);
        f.turns.start(childTurn.id);
        f.database.prepare(`INSERT INTO agent_thread_operations (
          id, source_conversation_id, source_turn_id, source_run_id, tool_call_id_hash, tool_name,
          request_fingerprint, status, child_conversation_id, target_turn_id, target_run_id,
          input_chars, result_json, failure_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'inertia_delegate_task', ?, 'completed', ?, ?, ?, 10, NULL, NULL, ?, ?)`).run(
          operationId,
          parent.id,
          parentTurn.id,
          parentTurn.runId,
          depth.toString(16).padStart(64, "a"),
          depth.toString(16).padStart(64, "b"),
          child.id,
          childTurn.id,
          childTurn.runId,
          now,
          now,
        );
        f.database.prepare(`INSERT INTO agent_managed_conversations (
          child_conversation_id, source_conversation_id, source_turn_id, source_run_id,
          root_conversation_id, source_harness_id, depth, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
          child.id,
          parent.id,
          parentTurn.id,
          parentTurn.runId,
          f.source.id,
          parentTurn.harnessId,
          Math.min(depth, 2),
          now,
        );
        const task = await f.service.create({
          operationId,
          kind: "original",
          originalTaskId: null,
          parentConversationId: parent.id,
          sourceTurnId: parentTurn.id,
          sourceRunId: parentTurn.runId,
          childConversationId: child.id,
          firstChildTurnId: childTurn.id,
          firstChildRunId: childTurn.runId,
          title: `Level ${depth}`,
          role: null,
          route: {
            providerId: child.providerId,
            harnessId: child.modelSelection.harnessId,
            modelId: child.modelSelection.modelId,
            reasoningEffort: null,
          },
          accessMode: child.accessMode,
          interactionMode: child.interactionMode,
          workspace: "project",
          completionWake: "always",
        });
        chain.push(f.service.view(task.taskId));
        parentId = child.id;
        parentTurn = childTurn;
      }

      const cancelled = await f.invoke("inertia_cancel_task", { taskId: level1.taskId });
      expect(cancelled.success).toBe(true);
      await f.drain();

      for (const level of chain) {
        expect(f.service.view(level.taskId)).toMatchObject({
          status: "cancelled",
          delivery: { state: "disposed" },
        });
        expect(f.turns.stopped).toContain(level.firstTurnId);
      }
    } finally {
      await f.close();
    }
  });

  it("C3: lets a parent cancel children that run above its lowered access mode, at preflight and at execution", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const parentChild = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Elevated child" }));
      const childCtx = {
        conversation: f.store.conversation(parentChild.conversationId),
        turn: f.store.agentTurn(parentChild.firstTurnId),
      };
      const grandchild = parsed<DelegatedTaskView>(
        await f.invokeAs(childCtx, "inertia_delegate_task", { ...TASK, title: "Nested grandchild" }),
      );
      f.store.updateConversation(f.source.id, { accessMode: "supervised" });
      f.store.updateConversation(parentChild.conversationId, { accessMode: "full" });

      const cancelled = await f.invoke("inertia_cancel_task", { taskId: parentChild.taskId }, {
        approval: async () => {
          f.store.updateConversation(grandchild.conversationId, { accessMode: "full" });
          return "approve";
        },
      });
      expect(parsed(cancelled)).toEqual({ taskId: parentChild.taskId, status: "cancel_requested" });
      await f.drain();
      expect(f.turns.stopped).toEqual([parentChild.firstTurnId, grandchild.firstTurnId]);
      expect(f.active.has(parentChild.conversationId)).toBe(false);
      expect(f.active.has(grandchild.conversationId)).toBe(false);
    } finally {
      await f.close();
    }
  });

  it("C3: user Stop cascades to the delegated subtree while a non-user stop does not", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const childView = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const childCtx = {
        conversation: f.store.conversation(childView.conversationId),
        turn: f.store.agentTurn(childView.firstTurnId),
      };
      const grandView = parsed<DelegatedTaskView>(
        await f.invokeAs(childCtx, "inertia_delegate_task", { ...TASK, title: "Grandchild" }),
      );

      await requestAgentStop(
        { store: f.store, turns: f.turns as never },
        {
          conversationId: f.source.id,
          expectedTurnId: f.sourceTurn.id,
          cause: "agent",
          source: {
            actorId: "agent",
            commandId: `steer-stop-${randomUUID()}`,
            command: { type: "agent.stop", payload: { conversationId: f.source.id } },
          },
          rejection: null,
        },
      );
      expect(f.active.has(childView.conversationId)).toBe(true);
      expect(f.active.has(grandView.conversationId)).toBe(true);

      const nextParentTurn = f.beginTurn(f.source.id, "Continue");
      f.turns.start(nextParentTurn.id);
      await stopAgentCommand(
        { store: f.store, turns: f.turns as never },
        {
          type: "agent.stop",
          requestId: randomUUID(),
          payload: { conversationId: f.source.id, expectedTurnId: nextParentTurn.id },
        },
      );
      await f.drain();

      expect(f.active.has(childView.conversationId)).toBe(false);
      expect(f.active.has(grandView.conversationId)).toBe(false);
      expect(f.service.view(childView.taskId)).toMatchObject({ status: "cancelled", delivery: { state: "disposed" } });
      expect(f.service.view(grandView.taskId)).toMatchObject({ status: "cancelled", delivery: { state: "disposed" } });
    } finally {
      await f.close();
    }
  });

  it("C3: pins task-scoped queue withdrawal on cancel (only owning parent can queue agent items; user-queued items survive)", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const agentQueued = await f.invoke("inertia_send_message", {
        conversationId: view.conversationId,
        content: "Parent follow-up in queue",
        mode: "queue",
      });
      expect(agentQueued.success).toBe(true);
      const userItemId = randomUUID();
      f.store.orchestration.queue.enqueue({
        conversationId: view.conversationId,
        itemId: userItemId,
        content: "User message in child queue",
        kind: "message",
        createdBy: "user",
        creationSource: "web",
        followsThreadSelection: true,
        requestedAt: new Date().toISOString(),
        commandType: "message.queue.enqueue",
        source: {
          actorId: "human",
          commandId: `user-queue:${userItemId}`,
          command: { type: "message.queue.enqueue", conversationId: view.conversationId, itemId: userItemId },
        },
      });

      const outsider = f.store.createConversation(f.source.projectId, "Bystander", {
        providerId: f.source.providerId,
        modelSelection: f.source.modelSelection,
        interactionMode: "build",
        accessMode: "full",
      });
      const outsiderTurn = f.beginTurn(outsider.id, "Try to queue into another parent's child");
      f.turns.start(outsiderTurn.id);
      const outsiderQueue = await f.invokeAs(
        { conversation: outsider, turn: outsiderTurn },
        "inertia_send_message",
        { conversationId: view.conversationId, content: "Unauthorized queue", mode: "queue" },
      );
      expect(outsiderQueue.success).toBe(false);

      await f.invoke("inertia_cancel_task", { taskId: view.taskId });
      await f.drain();

      const remaining = f.store.orchestration.queue.listActive(view.conversationId);
      expect(remaining.map((item) => ({ id: item.id, createdBy: item.createdBy }))).toEqual([
        { id: userItemId, createdBy: "user" },
      ]);
    } finally {
      await f.close();
    }
  });

  it("C4: keeps workState working while a child message is queued, acknowledges on untruncated reads, and honors untilDelegatedWorkSettled", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const queuedId = randomUUID();
      f.database.prepare(`INSERT INTO queued_messages (
        id, conversation_id, content, attachments_json, intent_digest, route_identity,
        state, created_at, kind, created_by
      ) VALUES (?, ?, 'Next step', '[]', ?, '', 'waiting', ?, 'message', 'agent')`).run(
        queuedId,
        view.conversationId,
        queuedIntentDigest("Next step", []),
        new Date().toISOString(),
      );
      await f.settle(view.firstTurnId, "completed", "Part 1 done.");
      expect(f.service.view(view.taskId)).toMatchObject({ status: "running", workState: "working" });

      const waitWhileQueued = parsed<{ outcome: string; timedOut: boolean; workState?: string }>(
        await f.invoke("inertia_wait_for_conversation", {
          conversationId: view.conversationId,
          timeoutMs: 1_000,
          untilDelegatedWorkSettled: true,
        }),
      );
      expect(waitWhileQueued).toMatchObject({ outcome: "timeout", timedOut: true, workState: "working" });

      f.database.prepare("DELETE FROM queued_messages WHERE id = ?").run(queuedId);
      await f.service.onChildEvidence(view.conversationId);
      expect(f.service.view(view.taskId)).toMatchObject({ status: "completed", workState: "result_available" });

      const settledWait = parsed<{ outcome: string; timedOut: boolean; workState?: string }>(
        await f.invoke("inertia_wait_for_conversation", {
          conversationId: view.conversationId,
          timeoutMs: 1_000,
          untilDelegatedWorkSettled: true,
        }),
      );
      expect(settledWait).toMatchObject({ outcome: "settled", timedOut: false, workState: "result_available" });

      expect(f.service.view(view.taskId).delivery.state).toBe("claimed");
      const latestRead = await f.invoke("inertia_get_latest_result", { conversationId: view.conversationId });
      expect(latestRead.success).toBe(true);
      expect(f.service.view(view.taskId).delivery.state).toBe("acknowledged");

      const second = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Read convo ack" }));
      await f.settle(second.firstTurnId, "completed", "Full readable summary.");
      expect(f.service.view(second.taskId).delivery.state).toBe("claimed");
      const readConvo = await f.invoke("inertia_read_conversation", { conversationId: second.conversationId });
      expect(readConvo.success).toBe(true);
      expect(f.service.view(second.taskId).delivery.state).toBe("acknowledged");

      const huge = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Truncated read" }));
      await f.settle(huge.firstTurnId, "completed", "A".repeat(20_000));
      expect(f.service.view(huge.taskId).delivery.state).toBe("claimed");
      const truncatedLatest = parsed<{ truncated: boolean }>(
        await f.invoke("inertia_get_latest_result", { conversationId: huge.conversationId }),
      );
      expect(truncatedLatest.truncated).toBe(true);
      expect(f.service.view(huge.taskId).delivery.state).toBe("claimed");

      const truncatedRead = parsed<{ truncated: boolean }>(
        await f.invoke("inertia_read_conversation", { conversationId: huge.conversationId }),
      );
      expect(truncatedRead.truncated).toBe(true);
      expect(f.service.view(huge.taskId).delivery.state).toBe("claimed");

      const searchRes = parsed<{ hits: Array<{ conversationId: string }> }>(
        await f.invoke("inertia_search_messages", { query: "Full readable summary" }),
      );
      expect(searchRes.hits.map((hit) => hit.conversationId)).not.toContain(second.conversationId);
    } finally {
      await f.close();
    }
  });

  it("C5: replays live delegate view, re-enters wait for mode wait, and releases key after interrupted attempt without task", async () => {
    const f = await createDelegationManagerFixture({ pollMs: 25 });
    try {
      const keyed = { ...TASK, clientRequestId: "live-replay-1" };
      const initial = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", keyed));
      expect(initial.status).toBe("running");

      await f.settle(initial.firstTurnId, "completed", "Live result arrived.");
      const approval = vi.fn(async (): Promise<AgentApprovalDecision> => "approve");
      const replayed = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", keyed, { approval }));
      expect(approval).not.toHaveBeenCalled();
      expect(replayed.taskId).toBe(initial.taskId);
      expect(replayed.status).toBe("completed");
      expect(replayed.result?.text).toBe("Live result arrived.");

      const waitKeyed = { ...TASK, title: "Wait replay", mode: "wait" as const, timeoutMs: 20, clientRequestId: "wait-replay-1" };
      const firstWait = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", waitKeyed));
      expect(firstWait.status).toBe("running");
      expect(firstWait.waitTimedOut).toBe(true);

      const secondWaitPromise = f.invoke("inertia_delegate_task", { ...waitKeyed, timeoutMs: 20 }, { approval });
      await new Promise((resolve) => setTimeout(resolve, 5));
      await f.settle(firstWait.firstTurnId, "completed", "Done during re-entered wait.");
      const secondWait = parsed<DelegatedTaskView>(await secondWaitPromise);
      expect(approval).not.toHaveBeenCalled();
      expect(secondWait.taskId).toBe(firstWait.taskId);
      expect(secondWait.status).toBe("completed");

      const interruptedKey = { ...TASK, title: "Interrupted retry", clientRequestId: "interrupted-key-1" };
      const preKey = f.store.agentThreadManagement.providerBackingNamespace(f.source.id, f.sourceTurn.runId);
      const { agentThreadClientRequestKey } = await import("../../src/server/persistence/agent-thread-management-repository");
      const { hostToolDigest } = await import("../../src/server/runtime/host-tool-digest");
      const clientRequestKey = agentThreadClientRequestKey({
        sourceConversationId: f.source.id,
        providerBackingId: preKey,
        toolName: "inertia_delegate_task",
        clientRequestId: interruptedKey.clientRequestId,
      });
      const failedOpId = "f".repeat(64);
      const now = new Date().toISOString();
      f.database.prepare(`INSERT INTO agent_thread_operations (
        id, source_conversation_id, source_turn_id, source_run_id, tool_call_id_hash, tool_name,
        request_fingerprint, status, child_conversation_id, target_turn_id, target_run_id,
        input_chars, result_json, failure_message, created_at, updated_at, client_request_key
      ) VALUES (?, ?, ?, ?, ?, 'inertia_delegate_task', ?, 'interrupted', NULL, NULL, NULL, 10, NULL, 'crashed', ?, ?, ?)`).run(
        failedOpId,
        f.source.id,
        f.sourceTurn.id,
        f.sourceTurn.runId,
        "e".repeat(64),
        hostToolDigest({ toolName: "inertia_delegate_task", arguments: interruptedKey }),
        now,
        now,
        clientRequestKey,
      );
      const freshAfterInterrupted = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", interruptedKey));
      expect(freshAfterInterrupted.taskId).not.toBe(failedOpId);
      expect(freshAfterInterrupted.status).toBe("running");

      const sendKeyed = {
        conversationId: initial.conversationId,
        content: "Follow-up with key",
        clientRequestId: "send-key-1",
      };
      const sendFirst = parsed<{ turnId: string }>(await f.invoke("inertia_send_message", sendKeyed));
      const sendReplay = parsed<{ turnId: string }>(await f.invoke("inertia_send_message", sendKeyed, { approval }));
      expect(sendReplay.turnId).toBe(sendFirst.turnId);
      expect(approval).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("C6: supports list_models search/caller/providers, providerId-only route resolution, and executedModel mismatch note", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const views = [
        {
          id: providerNativeBackendProfile("codex").id,
          displayName: "Codex",
          harnessId: "codex-app-server" as const,
          preset: "native" as const,
          source: "builtin" as const,
          routeKind: "account" as const,
          protocol: "openai-responses" as const,
          endpointHost: null,
          enabled: true,
          configurationRevision: 1,
          authState: "not-required" as const,
          connectionState: "idle" as const,
          compatibility: { state: "compatible" as const, reasonCode: "ok" as const },
          routing: { primaryModelId: "gpt-5" },
          models: [
            {
              id: "gpt-5",
              displayName: "GPT 5",
              alias: null,
              capabilities: [],
              contextWindowTokens: null,
              reasoningOptions: [{ value: "high", label: "High" }],
              compatibility: { state: "compatible" as const, reasonCode: "ok" as const },
            },
            {
              id: "o3-mini",
              displayName: "O3 Mini",
              alias: null,
              capabilities: [],
              contextWindowTokens: null,
              reasoningOptions: [],
              compatibility: { state: "compatible" as const, reasonCode: "ok" as const },
            },
          ],
        },
        {
          id: providerNativeBackendProfile("claude").id,
          displayName: "Claude",
          harnessId: "claude-agent-sdk" as const,
          preset: "native" as const,
          source: "builtin" as const,
          routeKind: "account" as const,
          protocol: "anthropic-messages" as const,
          endpointHost: null,
          enabled: true,
          configurationRevision: 1,
          authState: "not-required" as const,
          connectionState: "idle" as const,
          compatibility: { state: "compatible" as const, reasonCode: "ok" as const },
          routing: { primaryModelId: "claude-sonnet-4" },
          models: [
            {
              id: "claude-sonnet-4",
              displayName: "Claude Sonnet 4",
              alias: null,
              capabilities: [],
              contextWindowTokens: null,
              reasoningOptions: [{ value: "medium", label: "Medium" }],
              compatibility: { state: "compatible" as const, reasonCode: "ok" as const },
            },
          ],
        },
      ];
      const providerInfos: ProviderInfo[] = [
        {
          id: "codex",
          label: "Codex",
          command: "codex",
          available: true,
          version: "0.172.0",
          installState: "installed",
          authState: "authenticated",
          canRun: true,
          statusMessage: null,
          models: [],
          rateLimits: [],
          metadataState: {
            models: { freshness: "fresh", provenance: "provider", updatedAt: null, lastAttemptedAt: null, refreshing: false },
            rateLimits: { freshness: "fresh", provenance: "provider", updatedAt: null, lastAttemptedAt: null, refreshing: false },
          },
          agentThreadManagement: { state: "supported", detail: "Supported" },
        },
        {
          id: "claude",
          label: "Claude",
          command: "claude",
          available: true,
          version: "1.0.0",
          installState: "installed",
          authState: "authenticated",
          canRun: true,
          statusMessage: null,
          models: [],
          rateLimits: [],
          metadataState: {
            models: { freshness: "fresh", provenance: "provider", updatedAt: null, lastAttemptedAt: null, refreshing: false },
            rateLimits: { freshness: "fresh", provenance: "provider", updatedAt: null, lastAttemptedAt: null, refreshing: false },
          },
          agentThreadManagement: { state: "supported", detail: "Supported" },
        },
      ];
      const currentConversation: Conversation = {
        ...f.source,
        providerId: "codex",
        accessMode: "auto-edit",
        interactionMode: "plan",
        modelSelection: {
          ...providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5" }),
          reasoningEffort: "high",
        },
      };

      const searched = parsed<{
        caller: { route: { providerId: string; modelId: string }; accessMode: string; interactionMode: string };
        providers: Array<{ providerId: string; hostTools: boolean; accessModes: string[]; interactionModes: string[]; reasoningEfforts: string[] }>;
        backends: Array<{ backendProfileId: string; models: Array<{ modelId: string }> }>;
        omitted: { backends: number; models: number };
      }>(await listModelRoutes(
        currentConversation,
        { search: "sonnet" },
        { profiles: () => views as never, providerInfo: () => providerInfos, accepts: () => true },
        new AbortController().signal,
      ));
      expect(searched.caller).toMatchObject({
        route: { providerId: "codex", modelId: "gpt-5", reasoningEffort: "high" },
        accessMode: "auto-edit",
        interactionMode: "plan",
      });
      expect(searched.backends).toHaveLength(1);
      expect(searched.backends[0]!.models.map((m) => m.modelId)).toEqual(["claude-sonnet-4"]);
      expect(searched.providers.find((p) => p.providerId === "claude")).toMatchObject({
        hostTools: true,
        accessModes: ["supervised", "auto-edit", "full"],
        interactionModes: ["build", "plan"],
        reasoningEfforts: ["medium"],
      });
      expect(searched.omitted).toEqual({ backends: 0, models: 0 });

      const resolved = resolveRouteSelection(
        {
          detail: (profileId) => views.find((v) => v.id === profileId) as never,
          validateSelection: (selection) => selection,
        },
        currentConversation,
        { providerId: "claude" },
      );
      expect(resolved.backendProfileId).toBe(providerNativeBackendProfile("claude").id);
      expect(resolved.modelId).toBe("claude-sonnet-4");

      f.store.updateConversation(f.source.id, {
        modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5" }),
      });
      const delegated = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      f.store.turnLedgerRepository.recordExecutedModel(delegated.firstTurnId, "gpt-5-mini-rerouted");
      await f.settle(delegated.firstTurnId, "completed", "Actual answer.");

      const taskView = f.service.view(delegated.taskId);
      expect(taskView.result?.executedModel).toBe("gpt-5-mini-rerouted");
      expect(taskView.result?.text).toBe(
        "Requested gpt-5; the provider reported running gpt-5-mini-rerouted.\n\nActual answer.",
      );
    } finally {
      await f.close();
    }
  });

  it("C6: treats a model alias resolved to its full model id as the requested model", async () => {
    const f = await createDelegationManagerFixture();
    try {
      f.store.updateConversation(f.source.id, {
        modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "opus" }),
      });
      const aliased = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      f.store.turnLedgerRepository.recordExecutedModel(aliased.firstTurnId, "claude-opus-5-5");
      await f.settle(aliased.firstTurnId, "completed", "Aliased answer.");
      const aliasedView = f.service.view(aliased.taskId);
      expect(aliasedView.result?.executedModel).toBe("claude-opus-5-5");
      expect(aliasedView.result?.text).toBe("Aliased answer.");
    } finally {
      await f.close();
    }
  });

  it("C6: still notes a different model when an alias was rerouted", async () => {
    const f = await createDelegationManagerFixture();
    try {
      f.store.updateConversation(f.source.id, {
        modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "opus[1m]" }),
      });
      const rerouted = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      f.store.turnLedgerRepository.recordExecutedModel(rerouted.firstTurnId, "claude-sonnet-5-5");
      await f.settle(rerouted.firstTurnId, "completed", "Rerouted answer.");
      expect(f.service.view(rerouted.taskId).result?.text).toBe(
        "Requested opus[1m]; the provider reported running claude-sonnet-5-5.\n\nRerouted answer.",
      );
    } finally {
      await f.close();
    }
  });

  it("C6: carries a harness metadata executedModel event through the projector and ledger into the delegated task view", async () => {
    const f = await createDelegationManagerFixture();
    try {
      f.store.updateConversation(f.source.id, {
        modelSelection: providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5" }),
      });
      const delegated = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const turn = f.store.agentTurn(delegated.firstTurnId);
      const transition = vi.fn(() => true);
      const applyProviderMetadata = vi.fn();
      const projector = new TurnProviderEventProjector({
        store: f.store,
        hooks: { broadcast: vi.fn(), broadcastSnapshot: vi.fn(), applyProviderMetadata } as unknown as TurnControllerHooks,
        agentPlans: new Map(),
        streams: {} as never,
        activities: {} as never,
        interactions: {} as never,
        scheduler: defaultTurnScheduler(),
        now: () => new Date().toISOString(),
        transition,
        observeSubagent: () => false,
        failReusedSession: () => undefined,
      });
      projector.project({
        conversation: f.store.conversation(delegated.conversationId),
        turn,
      } as unknown as ActiveTurn, {
        providerId: "codex",
        conversationId: delegated.conversationId,
        runId: turn.runId,
        turnId: turn.id,
        type: "metadata",
        metadata: { executedModel: "gpt-5-mini-rerouted" },
        source: "provider",
        complete: false,
      });
      expect(transition).not.toHaveBeenCalled();
      expect(applyProviderMetadata).not.toHaveBeenCalled();

      await f.settle(delegated.firstTurnId, "completed", "Actual answer.");
      const taskView = f.service.view(delegated.taskId);
      expect(taskView.result?.executedModel).toBe("gpt-5-mini-rerouted");
      expect(taskView.result?.text).toBe(
        "Requested gpt-5; the provider reported running gpt-5-mini-rerouted.\n\nActual answer.",
      );
    } finally {
      await f.close();
    }
  });
});
