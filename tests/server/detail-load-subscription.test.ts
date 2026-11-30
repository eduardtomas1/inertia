// @inertia-test-suite portable
import { randomUUID } from "node:crypto";
import type WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderTerminalResumeRegistry } from "../../src/server/provider/terminal-resume";
import { createConversationCommandHandler } from "../../src/server/runtime/commands/conversation-commands";
import { clientCommandSchema, type ServerEvent } from "../../src/shared/contracts";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

describe("conversation.detail.load subscription opt-out", () => {
  it("loads a chat without touching any subscription slot when subscribe is false", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const sent: ServerEvent[] = [];
      const ensureConversationSubscription = vi.fn();
      const handle = createConversationCommandHandler({
        store,
        conversationAttachments: { release: async () => undefined } as never,
        providers: {} as never,
        backendProfileController: {} as never,
        workspaceRuns: {} as never,
        providerTerminalResumes: new ProviderTerminalResumeRegistry(store.conversationWork),
        runtimeSync: { broadcast: () => undefined, ensureConversationSubscription, cursor: () => null } as never,
        deletedConversationIds: new Set<string>(),
        dataDirectory: fixture.runtime.directory,
        rememberDeletedConversation: () => undefined,
        forgetRemoteTranscript: () => undefined,
        broadcastSnapshot: () => undefined,
        publicError: (error: unknown) => String(error),
        send: (_socket: unknown, event: ServerEvent) => { sent.push(event); },
      } as never);
      const load = (payload: Record<string, unknown>) => handle({} as WebSocket, clientCommandSchema.parse({
        requestId: randomUUID(), type: "conversation.detail.load", payload: { conversationId: fixture.parentId, ...payload },
      }));
      await load({ subscribe: false });
      expect(ensureConversationSubscription).not.toHaveBeenCalled();
      expect(sent.at(-1)).toMatchObject({ type: "request.result", result: { kind: "conversation.detail", state: "ready" } });
      await load({});
      await load({ subscribe: true });
      expect(ensureConversationSubscription).toHaveBeenCalledTimes(2);
    } finally { fixture.close(); }
  });

  it("accepts only a boolean subscribe field", () => {
    const command = (subscribe: unknown) => ({
      requestId: randomUUID(), type: "conversation.detail.load",
      payload: { conversationId: randomUUID(), subscribe },
    });
    expect(clientCommandSchema.safeParse(command(false)).success).toBe(true);
    expect(clientCommandSchema.safeParse(command("no")).success).toBe(false);
  });
});
