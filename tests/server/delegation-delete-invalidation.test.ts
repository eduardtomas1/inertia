// @inertia-test-suite portable
import { randomUUID } from "node:crypto";
import type WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderTerminalResumeRegistry } from "../../src/server/provider/terminal-resume";
import { registerDelegationSubtreeCancel } from "../../src/server/runtime/commands/agent-stop-command";
import { createConversationCommandHandler } from "../../src/server/runtime/commands/conversation-commands";
import type { RuntimeMutationEvent } from "../../src/shared/contracts";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture, type DelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

function handler(
  fixture: DelegationFixture,
  events: RuntimeMutationEvent[],
  terminals = new ProviderTerminalResumeRegistry(fixture.runtime.store.conversationWork),
) {
  const store = fixture.runtime.store;
  return createConversationCommandHandler({
    store,
    conversationAttachments: { release: async () => undefined } as never,
    providers: {} as never,
    backendProfileController: {} as never,
    workspaceRuns: {} as never,
    providerTerminalResumes: terminals,
    runtimeSync: { broadcast: (event: RuntimeMutationEvent) => { events.push(event); } } as never,
    deletedConversationIds: new Set<string>(),
    dataDirectory: fixture.runtime.directory,
    rememberDeletedConversation: () => undefined,
    forgetRemoteTranscript: () => undefined,
    broadcastSnapshot: () => undefined,
    publicError: (error) => String(error),
    send: () => undefined,
  });
}

function invalidated(events: RuntimeMutationEvent[]): string[] {
  return events.flatMap((event) => event.type === "conversation.detail.invalidated" ? [event.conversationId] : []).sort();
}

describe("deleting a chat that delegated or was delegated", () => {
  it("deletes a deleted parent's delegated children with it and invalidates nothing else", async () => {
    const fixture = await createDelegationFixture();
    try {
      const parent = fixture.conversation("Disposable parent");
      const source = fixture.queue(parent, "Delegate");
      const first = fixture.delegate(source);
      await fixture.finish(first.childTurn);
      fixture.delegation.finalizeIfReady(first.task.taskId);
      const second = fixture.delegate(source);
      fixture.followUp(first.task, source);
      const plain = fixture.conversation("Unrelated chat");
      const events: RuntimeMutationEvent[] = [];
      const outcome = await handler(fixture, events)({} as WebSocket, {
        type: "conversation.delete", requestId: randomUUID(), payload: { conversationId: parent },
      });
      expect(outcome).toBe("mutation");
      expect(fixture.runtime.store.conversationShell(first.childId)).toBeNull();
      expect(fixture.runtime.store.conversationShell(second.childId)).toBeNull();
      expect(fixture.runtime.store.conversationShell(parent)).toBeNull();
      expect(fixture.runtime.store.conversationShell(plain)).not.toBeNull();
      expect(invalidated(events)).not.toContain(plain);
      expect(invalidated(events).every((id) => id === parent)).toBe(true);
    } finally { fixture.close(); }
  });

  it("invalidates the parent when a delegated child is deleted", async () => {
    const fixture = await createDelegationFixture();
    try {
      const parent = fixture.conversation("Coordinating parent");
      const { childId, childTurn, task } = fixture.delegate(fixture.queue(parent, "Delegate"));
      await fixture.finish(childTurn);
      fixture.delegation.finalizeIfReady(task.taskId);
      const events: RuntimeMutationEvent[] = [];
      await handler(fixture, events)({} as WebSocket, {
        type: "conversation.delete", requestId: randomUUID(), payload: { conversationId: childId },
      });
      expect(invalidated(events)).toEqual([parent]);
    } finally { fixture.close(); }
  });

  it("refuses a parent delete before cancelling or deleting anything when a sibling's resumed terminal holds the shared checkout", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const parent = fixture.conversation("Parent on the project checkout");
      const sibling = fixture.conversation("Sibling with a resumed terminal");
      const source = fixture.queue(parent, "Delegate");
      const finished = fixture.delegate(source);
      await fixture.finish(finished.childTurn);
      const running = fixture.delegate(source);
      const terminals = new ProviderTerminalResumeRegistry(store.conversationWork);
      expect(terminals.acquire(sibling)).toBe(true);
      expect(terminals.isActive(parent)).toBe(false);
      const cancelSubtree = vi.fn(async () => [] as string[]);
      const unregister = registerDelegationSubtreeCancel(store, cancelSubtree);
      const deleteConversation = vi.spyOn(store, "deleteConversation");
      try {
        await expect(handler(fixture, [], terminals)({} as WebSocket, {
          type: "conversation.delete", requestId: randomUUID(), payload: { conversationId: parent },
        })).rejects.toThrow("End the resumed provider terminal before deleting this thread.");
        expect(cancelSubtree).not.toHaveBeenCalled();
        expect(deleteConversation).not.toHaveBeenCalled();
        for (const id of [parent, finished.childId, running.childId, sibling]) {
          expect(store.conversationShell(id)).not.toBeNull();
        }
        expect(fixture.delegation.get(running.task.taskId)?.status).toBe(running.task.status);
        expect(terminals.isActive(parent)).toBe(false);
        expect(terminals.isActive(sibling)).toBe(true);

        terminals.release(sibling);
        await handler(fixture, [], terminals)({} as WebSocket, {
          type: "conversation.delete", requestId: randomUUID(), payload: { conversationId: parent },
        });
        expect(cancelSubtree).toHaveBeenCalledWith(parent, "user-delete");
        expect(store.conversationShell(parent)).toBeNull();
        expect(store.conversationShell(running.childId)).toBeNull();
      } finally {
        unregister();
      }
    } finally { fixture.close(); }
  });
});
