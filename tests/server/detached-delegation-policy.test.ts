// @inertia-test-suite portable
import { afterEach, describe, expect, it } from "vitest";

import { createDetachedChatRuntimeSecurity } from "../../src/server/runtime/detached-chat-runtime-security";
import type { RuntimeClientAuthority } from "../../src/server/runtime/runtime-client-authority";
import type { ClientCommand } from "../../src/shared/contracts";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture, type DelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

const REQUEST = "11111111-1111-4111-8111-111111111111";

function security(fixture: DelegationFixture) {
  const store = fixture.runtime.store;
  return createDetachedChatRuntimeSecurity({
    websocketPath: "/runtime",
    store,
    snapshot: () => store.shellSnapshot(),
    pendingApprovals: new Map(),
    pendingInputs: new Map(),
  });
}

function detached(conversationId: string): RuntimeClientAuthority {
  return { kind: "detached-chat", conversationId, clientId: "window-1" };
}

function taskCommands(taskId: string, parentConversationId: string): ClientCommand[] {
  return [
    { type: "delegation.task.cancel", requestId: REQUEST, payload: { taskId } },
    { type: "delegation.wake.set", requestId: REQUEST, payload: { taskId, armed: false } },
    { type: "delegation.delivery.send", requestId: REQUEST, payload: { parentConversationId } },
    { type: "delegation.delivery.dismiss", requestId: REQUEST, payload: { parentConversationId, taskIds: [taskId] } },
  ];
}

async function scenario() {
  const fixture = await createDelegationFixture();
  const owned = fixture.delegate(fixture.queue(fixture.parentId, "Delegate the cache probe"));
  const foreignParent = fixture.conversation("Another parent");
  const foreign = fixture.delegate(fixture.queue(foreignParent, "Delegate elsewhere"));
  return { fixture, owned, foreign, foreignParent, guard: security(fixture) };
}

describe("detached delegation policy", () => {
  it("lets a detached parent cancel, re-arm, send and dismiss its own delegated tasks", async () => {
    const { fixture, owned, guard } = await scenario();
    try {
      for (const command of taskCommands(owned.task.taskId, fixture.parentId)) {
        expect(guard.authorizationError(detached(fixture.parentId), command), command.type).toBeNull();
      }
      expect(guard.authorizationError(detached(fixture.parentId), {
        type: "delegation.delivery.dismiss", requestId: REQUEST, payload: { parentConversationId: fixture.parentId },
      })).toBeNull();
    } finally { fixture.close(); }
  });

  it("refuses every delegation command for another chat's task and for a task whose child is the detached chat", async () => {
    const { fixture, owned, foreign, foreignParent, guard } = await scenario();
    try {
      for (const command of taskCommands(foreign.task.taskId, foreignParent)) {
        expect(guard.authorizationError(detached(fixture.parentId), command), `${command.type} foreign`).not.toBeNull();
        expect(guard.authorizationError({ kind: "main" }, command), `${command.type} main`).toBeNull();
      }
      for (const command of taskCommands(owned.task.taskId, fixture.parentId)) {
        expect(guard.authorizationError(detached(owned.childId), command), `${command.type} as child`).not.toBeNull();
      }
      expect(guard.authorizationError(detached(fixture.parentId), {
        type: "delegation.delivery.dismiss", requestId: REQUEST,
        payload: { parentConversationId: fixture.parentId, taskIds: [owned.task.taskId, foreign.task.taskId] },
      }), "dismiss mixing a foreign task").not.toBeNull();
      expect(guard.authorizationError(detached(fixture.parentId), {
        type: "delegation.task.cancel", requestId: REQUEST, payload: { taskId: "f".repeat(64) },
      }), "unknown task").not.toBeNull();
    } finally { fixture.close(); }
  });

  it("keeps refusing commands aimed at the child itself from the detached parent", async () => {
    const { fixture, owned, guard } = await scenario();
    try {
      const childCommands = [
        { type: "agent.stop", requestId: REQUEST, payload: { conversationId: owned.childId } },
        { type: "agent.approval.respond", requestId: REQUEST, payload: { conversationId: owned.childId, requestId: "approval", decision: "approve" } },
        { type: "agent.input.respond", requestId: REQUEST, payload: { conversationId: owned.childId, requestId: "input", answers: {} } },
      ] as unknown as ClientCommand[];
      for (const command of childCommands) {
        expect(guard.authorizationError(detached(fixture.parentId), command), command.type).not.toBeNull();
      }
    } finally { fixture.close(); }
  });
});
