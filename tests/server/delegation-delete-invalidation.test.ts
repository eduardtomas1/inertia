// @inertia-test-suite portable
import { randomUUID } from "node:crypto";
import type WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";

import { ProviderTerminalResumeRegistry } from "../../src/server/provider/terminal-resume";
import { createConversationCommandHandler } from "../../src/server/runtime/commands/conversation-commands";
import type { RuntimeMutationEvent } from "../../src/shared/contracts";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture, type DelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

function handler(fixture: DelegationFixture, events: RuntimeMutationEvent[]) {
  const store = fixture.runtime.store;
  return createConversationCommandHandler({
    store,
    conversationAttachments: { release: async () => undefined } as never,
    providers: {} as never,
    backendProfileController: {} as never,
    workspaceRuns: {} as never,
    providerTerminalResumes: new ProviderTerminalResumeRegistry(store.conversationWork),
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
});
