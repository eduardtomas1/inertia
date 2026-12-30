// @inertia-test-suite portable
import { randomUUID } from "node:crypto";
import type WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationAttachmentStore } from "../../src/node/conversation-attachment-store";
import { handlePrivateConnectQueueCommand, projectPrivateConnectQueue } from "../../src/server/private-connect/queue-gateway";
import { createQueuedMessageRuntime } from "../../src/server/runtime/queued-message-runtime";
import { CHECKOUT_RESTORE_IN_PROGRESS } from "../../src/server/runtime/conversation-work-authority";
import { hold, release, UPDATE_HOLD_MESSAGE } from "../../src/server/runtime/update-hold";
import type { TurnInteractionCommandDependencies } from "../../src/server/runtime/commands/turn-interaction-commands";
import {
  cleanupTurnControllerTestDirectories, createTurnControllerTestRuntime,
  flushTurnControllerTestPromises, turnControllerTestIdentity, turnControllerTestProviderInfo,
} from "../support/turn-controller-runtime";

afterEach(cleanupTurnControllerTestDirectories);

async function fixture() {
  let queue: ReturnType<typeof createQueuedMessageRuntime> | undefined;
  const runtime = await createTurnControllerTestRuntime({ onTurnSettled: (turn) => queue?.onTurnSettled(turn) });
  const attachments = await ConversationAttachmentStore.open(runtime.directory);
  const abort = new AbortController();
  const dependencies: TurnInteractionCommandDependencies = {
    store: runtime.store, turns: runtime.controller, conversationAttachments: attachments,
    backendProfileController: {
      validateSelection: (selection: unknown) => selection,
      isExternalSelection: () => false, readiness: async () => null,
    } as unknown as TurnInteractionCommandDependencies["backendProfileController"],
    isolatedRuns: { has: () => false } as unknown as TurnInteractionCommandDependencies["isolatedRuns"],
    workspaceRuns: {} as TurnInteractionCommandDependencies["workspaceRuns"],
    pendingApprovals: new Map(), pendingInputs: new Map(), dataDirectory: runtime.directory, enableProviders: true,
    attachmentResolver: {
      resolvePayloads: async () => [], releaseAll: async () => undefined, relinquishAll: async () => undefined,
    } as unknown as TurnInteractionCommandDependencies["attachmentResolver"],
    generatedAttachments: { release: async () => undefined } as unknown as TurnInteractionCommandDependencies["generatedAttachments"],
    workflows: { resolveTurnSkills: async () => ({ inputs: [], routeKey: null }), assertTurnSkillsCurrent: () => undefined } as unknown as TurnInteractionCommandDependencies["workflows"],
    providerTerminalResumes: { isActive: () => false, acquireWhenAvailable: async () => true, release: () => undefined } as unknown as TurnInteractionCommandDependencies["providerTerminalResumes"],
    providerInfo: () => [turnControllerTestProviderInfo()], broadcast: () => undefined,
    broadcastSnapshot: () => undefined, send: () => undefined,
  };
  queue = createQueuedMessageRuntime(dependencies, { signal: abort.signal, track: (operation) => operation() });
  const queued = (queueHeld = false) => {
    const id = randomUUID();
    runtime.store.orchestration.queue.enqueue({ conversationId: runtime.conversationId, itemId: id, content: "Send me now.", queueHeld });
    return id;
  };
  return {
    ...runtime, queue, queued, dependencies,
    close: async () => {
      abort.abort();
      await flushTurnControllerTestPromises();
      await runtime.controller.dispose();
      await attachments.close();
      runtime.store.close();
    },
  };
}

describe("Private Connect send now", () => {
  it.each(["held", "blocked"])("rejects Send now on a %s item during review and accepts the same request after it ends", async (state) => {
    const f = await fixture();
    try {
      const id = f.queued(state === "held");
      const conversationId = f.conversationId;
      const queue = f.store.orchestration.queue;
      if (state === "blocked") queue.block({ conversationId, itemId: id, blockedReason: "dispatch-failed", detail: "Offline" });
      const before = queue.getItem(id);
      const reviewing = vi.spyOn(f.dependencies.isolatedRuns, "has").mockReturnValue(true);
      const requestId = randomUUID();
      const send = () => f.queue.handler(null as unknown as WebSocket, {
        type: "message.queue.send", requestId, payload: { conversationId, id },
      });
      await expect(send()).rejects.toThrow("read-only review");
      await expect(f.queue.sendNow(conversationId, id, randomUUID())).rejects.toThrow("read-only review");
      expect(queue.getItem(id)).toEqual(before);
      expect(queue.getState(conversationId)?.pendingSendIntent).toBeFalsy();
      expect(f.provider.runCount).toBe(0);
      reviewing.mockReturnValue(false);
      await send();
      await vi.waitFor(() => expect(f.provider.runCount).toBe(1));
      expect(queue.getItem(id)?.state).toBe("delivered");
    } finally { await f.close(); }
  });

  it("coalesces repeated wakeups while a review is running", async () => {
    const f = await fixture();
    const timers = vi.spyOn(globalThis, "setTimeout");
    try {
      f.queued();
      vi.spyOn(f.dependencies.isolatedRuns, "has").mockReturnValue(true);
      for (let i = 0; i < 4; i += 1) await f.queue.schedule(f.conversationId);
      expect(timers.mock.calls.filter(([, ms]) => ms === 1_000)).toHaveLength(1);
      expect(f.provider.runCount).toBe(0);
    } finally {
      timers.mockRestore();
      await f.close();
    }
  });

  it("refuses to steer a queued message into the running turn during an update hold", async () => {
    const f = await fixture();
    let owner: number | undefined;
    try {
      const initial = f.controller.queue({ conversationId: f.conversationId, content: "First task" });
      f.controller.start(initial.turn.id);
      f.provider.emit({ ...turnControllerTestIdentity(f), type: "status", status: "running" });
      const id = f.queued();
      owner = hold();
      await expect(f.queue.sendNow(f.conversationId, id, randomUUID(), { textOnly: true })).rejects.toThrow(UPDATE_HOLD_MESSAGE);
      await flushTurnControllerTestPromises();
      expect(f.provider.steerCalls).toEqual([]);
      expect(f.store.orchestration.queue.getItem(id)).toMatchObject({ state: "waiting", dispatchOrdinal: 0 });
    } finally { release(owner); await f.close(); }
  });

  it("refuses to send a queued message while its checkout is being restored", async () => {
    const f = await fixture();
    try {
      const id = f.queued(true);
      expect(f.store.conversationWork.reserve(f.conversationId)).toBe(true);
      expect(f.store.conversationWork.claimRestoreCheckout(f.conversationId)).toBe(true);
      await expect(f.queue.sendNow(f.conversationId, id, randomUUID(), { textOnly: true }))
        .rejects.toThrow(CHECKOUT_RESTORE_IN_PROGRESS);
      f.store.conversationWork.releaseRestoreCheckout(f.conversationId);
      f.store.conversationWork.release(f.conversationId);
      await flushTurnControllerTestPromises();
      expect(f.provider.runCount).toBe(0);
      expect(f.store.orchestration.queue.getItem(id)).toMatchObject({ state: "waiting", dispatchOrdinal: 0 });
    } finally { await f.close(); }
  });

  it("returns the send now refusals to the paired device as typed responses", async () => {
    const f = await fixture();
    let owner: number | undefined;
    try {
      const conversation = f.store.conversation(f.conversationId);
      const subject = {
        deviceId: "device-1", sessionId: "session-1", scopes: ["view", "prompt"], projectIds: [conversation.projectId],
        grants: [], grantVersion: 1, expiresAt: "2030-01-01T00:00:00.000Z",
      } as unknown as Parameters<typeof handlePrivateConnectQueueCommand>[1];
      const send = (id: string, isActive = false) => handlePrivateConnectQueueCommand(
        f.store, subject, conversation,
        { type: "queue.send", requestId: randomUUID(), conversationId: f.conversationId, id },
        { send: (conversationId, itemId, _deviceId, requestId) => f.queue.sendNow(conversationId, itemId, requestId, { textOnly: true }) },
        undefined, { isActive },
      );
      const held = f.queued(true);
      const reviewing = vi.spyOn(f.dependencies.isolatedRuns, "has").mockReturnValue(true);
      await expect(send(held)).resolves.toMatchObject({ ok: false, code: "busy", message: expect.stringContaining("read-only review") });
      reviewing.mockReturnValue(false);
      owner = hold();
      await expect(send(held)).resolves.toMatchObject({ ok: false, code: "busy", message: UPDATE_HOLD_MESSAGE });
      release(owner);
      owner = undefined;
      expect(f.store.conversationWork.reserve(f.conversationId)).toBe(true);
      expect(f.store.conversationWork.claimRestoreCheckout(f.conversationId)).toBe(true);
      await expect(send(held)).resolves.toMatchObject({ ok: false, code: "busy", message: CHECKOUT_RESTORE_IN_PROGRESS });
      f.store.conversationWork.releaseRestoreCheckout(f.conversationId);
      f.store.conversationWork.release(f.conversationId);
      const initial = f.controller.queue({ conversationId: f.conversationId, content: "First task" });
      f.controller.start(initial.turn.id);
      f.provider.emit({ ...turnControllerTestIdentity(f), type: "status", status: "running" });
      const second = f.queued();
      await expect(send(second, true)).resolves.toMatchObject({ ok: false, code: "forbidden", message: "Send the first queued message first." });
      await flushTurnControllerTestPromises();
      expect(f.provider.steerCalls).toEqual([]);
      expect(f.store.orchestration.queue.getItem(second)).toMatchObject({ state: "waiting", dispatchOrdinal: 0 });
    } finally { release(owner); await f.close(); }
  });

  it("offers send now on a paired device only for the queued message the active turn accepts", async () => {
    const f = await fixture();
    try {
      const initial = f.controller.queue({ conversationId: f.conversationId, content: "First task" });
      f.controller.start(initial.turn.id);
      f.provider.emit({ ...turnControllerTestIdentity(f), type: "status", status: "running" });
      const first = f.queued();
      const second = f.queued();
      const project = (isActive: boolean) => Object.fromEntries(projectPrivateConnectQueue(f.store, f.store.conversation(f.conversationId),
        { isActive, waitingForLocalAction: false }).items.map(({ id, sendLabel }) => [id, sendLabel]));
      expect(project(true)).toEqual({ [first]: "send-now", [second]: "none" });
      expect(project(false)).toEqual({ [first]: "send-now", [second]: "send-now" });
    } finally { await f.close(); }
  });
});
