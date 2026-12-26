import { afterEach, expect, it, vi } from "vitest";
import { cleanupTurnControllerTestDirectories, createTurnControllerTestRuntime, flushTurnControllerTestPromises, turnControllerTestIdentity } from "../support/turn-controller-runtime";
import { stopManagedTurnForAgent } from "../../src/server/runtime/managed-turn-ownership";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

afterEach(cleanupTurnControllerTestDirectories);
it.each([
  ["codex", "completed", "accepted"],
  ["claude", "failed", "unconfirmed"],
] as const)("settles a %s follow-up acknowledged as its owner ended %s as %s", async (providerId, status, kind) => {
  const runtime = await createTurnControllerTestRuntime({}, providerId === "claude"
    ? { modelSelection: providerNativeModelSelection({ providerId: "claude", modelId: "provider-default" }) }
    : {});
  const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Start" });
  runtime.controller.start(queued.turn.id);
  runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "status", status: "running" });
  let accept!: (value: boolean) => void;
  vi.spyOn(runtime.provider, "steer").mockImplementation(async () => new Promise<boolean>((resolve) => { accept = resolve; }));
  const lease = runtime.controller.acquireFollowUpAdmission(runtime.conversationId)!;
  const acknowledged = vi.fn();
  const sending = runtime.controller.steer(lease, { content: "Follow up", imagePaths: [] }, [], acknowledged);
  await flushTurnControllerTestPromises();
  runtime.provider.resolve({ status }); await flushTurnControllerTestPromises();
  accept(true);
  await expect(sending).resolves.toMatchObject(kind === "accepted"
    ? { kind, message: { turnId: queued.turn.id, content: "Follow up" } }
    : { kind, message: "The follow-up was accepted as its turn ended. Check this chat before retrying." });
  expect(acknowledged).toHaveBeenCalledTimes(1);
  lease.release(); await flushTurnControllerTestPromises();
  expect(runtime.store.conversationDetail(runtime.conversationId)?.messages
    .filter((message) => message.content === "Follow up")).toHaveLength(kind === "accepted" ? 1 : 0);
  runtime.store.close();
});

it("retains orphaned follow-up images until the provider stop returns, including a failed first cleanup", async () => {
  const runtime = await createTurnControllerTestRuntime();
  runtime.provider.deferOwnedStop();
  const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Start" });
  runtime.controller.start(queued.turn.id);
  const lease = runtime.controller.acquireFollowUpAdmission(runtime.conversationId)!;
  const cleanup = vi.fn(async () => undefined).mockRejectedValueOnce(new Error("Transient file lock"));
  runtime.controller.deferFollowUpAttachmentCleanup(lease, cleanup);
  lease.release(); runtime.controller.cancel(runtime.conversationId);
  await flushTurnControllerTestPromises(); expect(cleanup).not.toHaveBeenCalled();
  runtime.provider.resolveOwnedStop();
  await flushTurnControllerTestPromises();
  expect(cleanup).toHaveBeenCalledTimes(2);
  runtime.provider.resolve({ status: "cancelled" });
  await flushTurnControllerTestPromises();
  expect(cleanup).toHaveBeenCalledTimes(2);
  runtime.store.close();
});

it("rejects cancellation with a stale run or turn owner", async () => {
  const runtime = await createTurnControllerTestRuntime();
  const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Keep this turn running." });
  runtime.controller.start(queued.turn.id);
  const owner = { turnId: queued.turn.id, runId: queued.turn.runId };
  expect(runtime.controller.activeIdentity(runtime.conversationId)).toEqual(owner);
  expect(runtime.controller.cancelOwned(runtime.conversationId, { ...owner, turnId: "old-turn" })).toBe(false);
  expect(runtime.controller.cancelOwned(runtime.conversationId, { ...owner, runId: "old-run" })).toBe(false);
  expect(runtime.controller.isActive(runtime.conversationId)).toBe(true);
  expect(runtime.controller.cancelOwned(runtime.conversationId, owner)).toBe(true);
  await runtime.controller.waitForProviderCleanup([runtime.conversationId]);
  expect(runtime.store.agentTurn(owner.turnId).status).toBe("cancelled");
  runtime.store.close();
});

it("does not report a stopped managed turn while its unfinished turn still owns the provider run", async () => {
  const runtime = await createTurnControllerTestRuntime();
  runtime.provider.deferOwnedStop();
  const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Keep this turn running." });
  runtime.controller.start(queued.turn.id);
  const owner = { turnId: queued.turn.id, runId: queued.turn.runId };
  const cleanupWait = vi.spyOn(runtime.controller, "waitForProviderCleanup").mockResolvedValue(undefined as never);
  await expect(stopManagedTurnForAgent(runtime.store, runtime.controller, runtime.conversationId, owner, "operation-1"))
    .rejects.toThrow("cleanup was not confirmed");
  expect(runtime.store.providerRunOwnership.forConversation(runtime.conversationId))
    .toEqual([expect.objectContaining(owner)]);
  cleanupWait.mockRestore();
  runtime.provider.resolveOwnedStop();
  runtime.provider.resolve({ status: "cancelled" });
  await runtime.controller.waitForProviderCleanup([runtime.conversationId]);
  expect(runtime.store.agentTurn(owner.turnId).status).toBe("cancelled");
  const replacement = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Replacement turn." });
  runtime.controller.start(replacement.turn.id);
  await flushTurnControllerTestPromises();
  await expect(stopManagedTurnForAgent(runtime.store, runtime.controller, runtime.conversationId, owner, "operation-1"))
    .resolves.toBe("stopped");
  expect(runtime.controller.activeIdentity(runtime.conversationId))
    .toEqual({ turnId: replacement.turn.id, runId: replacement.turn.runId });
  runtime.store.close();
});
