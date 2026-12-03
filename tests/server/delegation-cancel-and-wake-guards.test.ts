// @inertia-test-suite portable
import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import type { AgentInputRequest } from "../../src/shared/contracts";
import type { DelegatedTaskView } from "../../src/shared/orchestration-delegation";
import { queuedIntentDigest } from "../../src/server/persistence/queued-message-repository";
import { ChildQuestionWakeCoordinator } from "../../src/server/runtime/delegation/child-question-wake";
import { TASK_RUNNING_WAKE_NEXT, taskNeedsActionNext } from "../../src/server/runtime/delegation/task-view";
import { createDelegationManagerFixture, parsed, settleTurnRow, type DelegationManagerFixture } from "../support/delegation-manager-fixture";

const TASK = { task: "Audit the cache layer and summarize findings.", title: "Cache audit" };
const LATEST_RESULT_RUNNING_NEXT = "Still running; wait for it with inertia_wait_for_conversation, then call inertia_get_latest_result again.";

function question(conversationId: string, turnId: string, runId: string): AgentInputRequest {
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
  };
}

function queueUserMessage(f: DelegationManagerFixture, conversationId: string, state: "waiting" | "blocked"): string {
  const id = randomUUID();
  f.database.prepare(`INSERT INTO queued_messages (
    id, conversation_id, content, attachments_json, intent_digest, route_identity,
    state, created_at, kind, created_by
  ) VALUES (?, ?, 'User follow-up', '[]', ?, '', ?, ?, 'message', 'user')`).run(
    id,
    conversationId,
    queuedIntentDigest("User follow-up", []),
    state,
    new Date().toISOString(),
  );
  return id;
}

function coordinator(f: DelegationManagerFixture): ChildQuestionWakeCoordinator {
  return new ChildQuestionWakeCoordinator({
    store: f.store,
    turns: f.turns as never,
    pendingInputs: f.inputs,
    automaticWakes: () => true,
  });
}

describe("delegated task cancel always wins", () => {
  it("keeps a task with a held user message working, and finalizes it as cancelled once cancelled", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      queueUserMessage(f, view.conversationId, "blocked");
      await f.settle(view.firstTurnId, "completed", "Part one done.");
      expect(f.service.view(view.taskId)).toMatchObject({ status: "running", workState: "working" });

      const cancelled = parsed<{ status: string }>(await f.invoke("inertia_cancel_task", { taskId: view.taskId }));
      await f.drain();
      expect(cancelled.status).toBe("cancel_requested");
      expect(f.service.view(view.taskId)).toMatchObject({
        status: "cancelled",
        workState: "result_available",
        result: { turnId: view.firstTurnId, status: "cancelled" },
      });
      expect(f.store.queuedMessages.list(view.conversationId)).toHaveLength(1);
    } finally { await f.close(); }
  });

  it("does not wait for a waiting user message once the task is cancelled", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      queueUserMessage(f, view.conversationId, "waiting");
      await f.invoke("inertia_cancel_task", { taskId: view.taskId });
      await f.drain();
      expect(f.turns.stopped).toEqual([view.firstTurnId]);
      expect(f.service.view(view.taskId)).toMatchObject({ status: "cancelled", result: { turnId: view.firstTurnId } });
    } finally { await f.close(); }
  });

  it("leaves turns requested after the cancel out of the task's work and result", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      f.store.orchestration.delegation.requestCancel(view.taskId, null, "agent-cancel");
      const cancelAt = f.store.orchestration.delegation.get(view.taskId)!.cancelRequestedAt!;
      f.turns.cancel(view.conversationId);
      settleTurnRow(f.store, f.database, view.firstTurnId, "cancelled");
      const later = f.beginTurn(view.conversationId, "User's own request");
      const laterAt = new Date(Date.parse(cancelAt) + 1_000).toISOString();
      f.database.prepare("UPDATE agent_turns SET requested_at = ? WHERE id = ?").run(laterAt, later.id);
      f.turns.start(later.id);

      const reads = f.store.orchestration.delegation.reads;
      const task = f.store.orchestration.delegation.get(view.taskId)!;
      expect(reads.evaluate(task)).toMatchObject({ workState: "result_available", hasPendingChildTurns: false });
      expect(reads.outcome(task)).toMatchObject({ turnId: view.firstTurnId, status: "cancelled" });

      f.turns.active.delete(view.conversationId);
      settleTurnRow(f.store, f.database, later.id, "completed", "The user's work finished.");
      expect(reads.outcome(task)).toMatchObject({ turnId: view.firstTurnId, status: "cancelled" });
    } finally { await f.close(); }
  });
});

describe("parent Stop and delete keep finished results apart from running work", () => {
  it("on Stop cancels only running tasks and keeps a finished result pending without its wake", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const finished = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Finished" }));
      await f.settle(finished.firstTurnId, "completed", "Finished result.");
      expect(f.service.view(finished.taskId).delivery.state).toBe("claimed");
      const running = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Running" }));

      const cancelled = await f.service.cancelSubtree(f.source.id, "user-stop");
      await f.drain();
      expect(cancelled).toEqual([running.taskId]);
      expect(f.service.view(running.taskId)).toMatchObject({ status: "cancelled", delivery: { state: "disposed" } });
      expect(f.service.view(finished.taskId)).toMatchObject({
        status: "completed",
        wakeArmed: false,
        delivery: { state: "pending" },
      });
      expect(f.store.queuedMessages.activeDelegatedDelivery(f.source.id)).toBeNull();
    } finally { await f.close(); }
  });

  it("on Stop keeps a result the child finished on its own while the cancel was starting", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const delegation = f.store.orchestration.delegation;
      const requestCancel = delegation.requestCancel.bind(delegation);
      vi.spyOn(delegation, "requestCancel").mockImplementation((taskId, runId, actor) => {
        f.turns.active.delete(view.conversationId);
        settleTurnRow(f.store, f.database, view.firstTurnId, "completed", "Finished on its own.");
        delegation.finalizeIfReady(taskId);
        return requestCancel(taskId, runId, actor);
      });

      const cancelled = await f.service.cancelSubtree(f.source.id, "user-stop");
      await f.drain();
      expect(cancelled).toEqual([view.taskId]);
      expect(f.turns.stopped).toEqual([]);
      expect(f.service.view(view.taskId)).toMatchObject({
        status: "completed",
        wakeArmed: false,
        result: { turnId: view.firstTurnId, status: "completed" },
        delivery: { state: "pending" },
      });
      expect(f.store.queuedMessages.activeDelegatedDelivery(f.source.id)).toBeNull();
    } finally { await f.close(); }
  });

  it("on Stop keeps a successful result that lands after the cancel was recorded", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      vi.spyOn(f.turns, "cancelExact").mockImplementation((conversationId, identity) => {
        f.turns.active.delete(conversationId);
        f.turns.stopped.push(identity.turnId);
        settleTurnRow(f.store, f.database, identity.turnId, "completed", "Finished just before the stop.");
        return true;
      });

      await f.service.cancelSubtree(f.source.id, "user-stop");
      await f.drain();
      expect(f.store.orchestration.delegation.get(view.taskId)?.cancelRequestedBy).toBe("user-stop");
      expect(f.service.view(view.taskId)).toMatchObject({
        status: "completed",
        wakeArmed: false,
        result: { turnId: view.firstTurnId, status: "completed" },
        delivery: { state: "pending" },
      });
    } finally { await f.close(); }
  });

  it("an explicit task cancel still turns a racing success into a cancelled result", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      vi.spyOn(f.turns, "cancelExact").mockImplementation((conversationId, identity) => {
        f.turns.active.delete(conversationId);
        f.turns.stopped.push(identity.turnId);
        settleTurnRow(f.store, f.database, identity.turnId, "completed", "Finished just before the cancel.");
        return true;
      });

      await f.invoke("inertia_cancel_task", { taskId: view.taskId });
      await f.drain();
      expect(f.service.view(view.taskId)).toMatchObject({ status: "cancelled", delivery: { state: "disposed" } });
    } finally { await f.close(); }
  });

  it("on delete disposes finished results too, so nothing wakes the deleted parent", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const finished = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Finished" }));
      await f.settle(finished.firstTurnId, "completed", "Finished result.");
      const running = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Running" }));

      const cancelled = await f.service.cancelSubtree(f.source.id, "user-delete");
      await f.drain();
      expect(new Set(cancelled)).toEqual(new Set([finished.taskId, running.taskId]));
      expect(f.service.view(finished.taskId).delivery.state).toBe("disposed");
      expect(f.service.view(running.taskId)).toMatchObject({ status: "cancelled", delivery: { state: "disposed" } });
      expect(f.store.queuedMessages.activeDelegatedDelivery(f.source.id)).toBeNull();
    } finally { await f.close(); }
  });
});

describe("child-question wakes around parent waits and stops", () => {
  it("does not catch up child questions when the parent turn was cancelled, nor for stop-disarmed tasks later", async () => {
    const f = await createDelegationManagerFixture({ pollMs: 60_000 });
    try {
      coordinator(f);
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", TASK));
      const childTurn = f.store.agentTurn(view.firstTurnId);
      const request = question(view.conversationId, childTurn.id, childTurn.runId);
      f.inputs.set(request.id, request);

      f.active.delete(f.source.id);
      settleTurnRow(f.store, f.database, f.sourceTurn.id, "cancelled");
      await f.service.onTurnSettled(f.store.agentTurn(f.sourceTurn.id));
      expect(f.store.orchestration.queue.listActive(f.source.id)).toEqual([]);
      expect(f.turns.steers).toEqual([]);
      expect(f.service.view(view.taskId).delivery.state).toBe("disposed");

      const next = f.beginTurn(f.source.id, "Carry on");
      settleTurnRow(f.store, f.database, next.id, "completed", "Done.");
      await f.service.onTurnSettled(f.store.agentTurn(next.id));
      expect(f.store.orchestration.queue.listActive(f.source.id)).toEqual([]);
      expect(f.turns.steers).toEqual([]);
    } finally { await f.close(); }
  });

  it("skips only while a wait on the task is in progress, and wakes the parent once the wait has returned", async () => {
    const f = await createDelegationManagerFixture({ pollMs: 60_000 });
    try {
      const wakes = coordinator(f);
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, wake: "settled_only" }));
      const childTurn = f.store.agentTurn(view.firstTurnId);

      const abort = new AbortController();
      const waiting = f.service.wait({ conversationId: f.source.id, turnId: f.sourceTurn.id }, view.taskId, 30_000, abort.signal);
      await vi.waitFor(() => expect(f.service.signals.size).toBe(1));
      const first = question(view.conversationId, childTurn.id, childTurn.runId);
      expect(await wakes.onChildQuestion(first)).toEqual({ kind: "skipped", reason: "parent-waiting" });

      abort.abort();
      await expect(waiting).rejects.toThrow();
      const second = question(view.conversationId, childTurn.id, childTurn.runId);
      f.inputs.set(second.id, second);
      expect(["steered", "queued"]).toContain((await wakes.onChildQuestion(second)).kind);
      expect(wakes.hasWoken(view.conversationId, second.id)).toBe(true);
    } finally { await f.close(); }
  });

  it("wakes the parent for a question from an async settled_only task it is not waiting on", async () => {
    const f = await createDelegationManagerFixture({ pollMs: 60_000 });
    try {
      const wakes = coordinator(f);
      const view = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, wake: "settled_only" }));
      const childTurn = f.store.agentTurn(view.firstTurnId);
      const request = question(view.conversationId, childTurn.id, childTurn.runId);
      f.inputs.set(request.id, request);
      expect(["steered", "queued"]).toContain((await wakes.onChildQuestion(request)).kind);
      expect(wakes.hasWoken(view.conversationId, request.id)).toBe(true);
    } finally { await f.close(); }
  });
});

describe("inertia_get_latest_result on a running delegated child", () => {
  it("returns the task's own next instead of a polling hint", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const armed = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Armed" }));
      expect(parsed<{ next: string }>(await f.invoke("inertia_get_latest_result", { conversationId: armed.conversationId })).next)
        .toBe(TASK_RUNNING_WAKE_NEXT);

      const childTurn = f.store.agentTurn(armed.firstTurnId);
      const request = question(armed.conversationId, childTurn.id, childTurn.runId);
      f.inputs.set(request.id, request);
      expect(parsed<{ next: string }>(await f.invoke("inertia_get_latest_result", { conversationId: armed.conversationId })).next)
        .toBe(taskNeedsActionNext({ kind: "question", turnId: childTurn.id, requestId: request.id, agentAnswerable: true }));

      const silent = parsed<DelegatedTaskView>(await f.invoke("inertia_delegate_task", { ...TASK, title: "Silent", wake: "never" }));
      expect(parsed<{ next: string }>(await f.invoke("inertia_get_latest_result", { conversationId: silent.conversationId })).next)
        .toBe(LATEST_RESULT_RUNNING_NEXT);
    } finally { await f.close(); }
  });
});
