import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { pendingInteractionFlags } from "../../src/server/runtime/pending-interaction-flags";
import type { AgentApprovalRequest, AgentInputRequest } from "../../src/shared/contracts";

function input(conversationId: string, overrides: Partial<AgentInputRequest> = {}): AgentInputRequest {
  return {
    id: `input-${conversationId}`, providerId: "codex", conversationId, runId: "run", turnId: "turn", autoResolutionMs: null,
    questions: [{ id: "q", header: "Choice", question: "Which cache?", isOther: false, isSecret: false, allowMultiple: false,
      options: [{ id: "a", label: "A", description: "First" }] }],
    ...overrides,
  };
}

function approval(conversationId: string): AgentApprovalRequest {
  return {
    id: `approval-${conversationId}`, providerId: "codex", conversationId, runId: "run", turnId: "turn", kind: "command",
    title: "Run check", detail: null, command: "npm test", cwd: "/workspace", reason: null, networkScope: null,
    permissionRoots: [], availableDecisions: ["approve", "deny"],
  };
}

describe("pending interaction flags on conversation shells", () => {
  it("marks only input addressed to the user as user-only", () => {
    const flags = pendingInteractionFlags([approval("approval")], [
      input("answerable"),
      input("secret-question", { questions: [{ ...input("x").questions[0]!, isSecret: true }] }),
      input("permission", { grantsPermission: true }),
      input("context", { questions: [], conversationContextRequest: {
        requestId: "input-context", targetConversationId: "context", targetTurnId: "turn",
        requestedSourceConversationId: "other", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:05:00.000Z",
      } }),
      input("empty", { questions: [] }),
    ], ["secret-card"]);
    expect(flags("approval")).toEqual({ pendingApproval: true, pendingInput: false });
    expect(flags("answerable")).toEqual({ pendingApproval: false, pendingInput: true });
    for (const id of ["secret-question", "permission", "context", "empty", "secret-card"]) {
      expect(flags(id)).toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
    }
    expect(flags("idle")).toEqual({ pendingApproval: false, pendingInput: false });
  });

  it("keeps a user-only request visible when an answerable one waits in the same chat", () => {
    const flags = pendingInteractionFlags([], [input("both"), input("both", { id: "second", grantsPermission: true })], []);
    expect(flags("both")).toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
  });

  it("builds both the snapshot and single-shell pending flags with the same rule", () => {
    const source = readFileSync(resolve("src/server/index.ts"), "utf8");
    expect(source.match(/pendingInteractionFlags\(/gu)).toHaveLength(2);
    expect(source).not.toMatch(/pendingInput: \[\.\.\.pendingInputs/u);
  });
});
