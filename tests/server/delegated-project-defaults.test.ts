// @inertia-test-suite portable
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { PrivateConnectRuntimeGateway } from "../../src/server/private-connect/runtime-gateway";
import { resolveScheduledTaskEffectiveModelSelection } from "../../src/server/runtime/scheduled-tasks/scheduled-task-runtime";
import type { PrivateConnectRuntimeResponse } from "../../src/shared/private-connect/runtime-contract";
import {
  privateConnectPromptSafetyForHarness,
  UNSUPPORTED_PRIVATE_CONNECT_PROMPT_SAFETY,
} from "../../src/shared/private-connect/prompt-safety";
import type { ScheduledTask } from "../../src/shared/scheduled-tasks";
import { cleanupTurnControllerTestDirectories } from "../support/turn-controller-runtime";
import { createDelegationFixture, type DelegationFixture } from "../support/delegation-fixture";

afterEach(() => cleanupTurnControllerTestDirectories());

function claudeChild(fixture: DelegationFixture): string {
  const store = fixture.runtime.store;
  const projectId = store.conversation(fixture.parentId).projectId;
  const child = store.createConversation(projectId, "Delegated child on another model", {
    providerId: "claude", model: "claude-child-model", reasoningEffort: "", interactionMode: "build", accessMode: "supervised",
    lineage: { parentConversationId: fixture.parentId, relationshipToParent: "subagent" },
  });
  const now = "2030-01-01T00:00:00.000Z";
  fixture.database.prepare(`INSERT INTO delegated_tasks (task_id, parent_conversation_id, source_turn_id, source_run_id,
    child_conversation_id, operation_id, kind, original_task_id, status, completion_wake, wake_armed, delivery_state,
    delivery_generation, result_turn_id, created_at, updated_at)
    VALUES (?, ?, NULL, 'source-run', ?, NULL, 'original', NULL, 'running', 'always', 1, NULL, NULL, NULL, ?, ?)`)
    .run(createHash("sha256").update(randomUUID()).digest("hex"), fixture.parentId, child.id, now, now);
  fixture.database.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(now, child.id);
  return child.id;
}

describe("project defaults ignore delegated children", () => {
  it("never inherits a delegated child's model for an unbound scheduled task", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      claudeChild(fixture);
      expect(store.projectConversations(projectId)[0]?.providerId).toBe("claude");
      expect(resolveScheduledTaskEffectiveModelSelection(store, projectId, null))
        .toEqual(store.conversation(fixture.parentId).modelSelection);
    } finally { fixture.close(); }
  });

  it("judges an unbound scheduled task's Private Connect safety by a listed chat, not a delegated child", async () => {
    const fixture = await createDelegationFixture();
    try {
      const store = fixture.runtime.store;
      const projectId = store.conversation(fixture.parentId).projectId;
      const childId = claudeChild(fixture);
      const gateway = new PrivateConnectRuntimeGateway({
        shell: () => store.shellSnapshot(),
        conversation: (conversationId) => store.conversationShell(conversationId),
        detail: (conversationId) => store.conversationDetail(conversationId),
        isConversationActive: () => false,
        preparePrompt: async () => undefined,
        queuePrompt: () => ({ turnId: "turn" }),
        privateConnectPromptSafety: (conversation) => conversation.id === childId
          ? UNSUPPORTED_PRIVATE_CONNECT_PROMPT_SAFETY
          : privateConnectPromptSafetyForHarness("codex-app-server"),
      });
      expect(store.shellSnapshot().conversations[0]?.id).toBe(childId);
      const task = { projectId, accessMode: "supervised", modelSelection: null } as ScheduledTask;
      const rejection = (gateway as unknown as {
        unboundScheduledTaskPromptSafetyRejection(requestId: string, task: ScheduledTask): PrivateConnectRuntimeResponse | null;
      }).unboundScheduledTaskPromptSafetyRejection("request", task);
      expect(rejection).toBeNull();
    } finally { fixture.close(); }
  });
});
