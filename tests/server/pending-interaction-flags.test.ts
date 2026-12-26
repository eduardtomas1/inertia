import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  pendingInteractionConversationIds, pendingInteractionFlags, subagentParentId, withSubagentRollUp,
} from "../../src/server/runtime/pending-interaction-flags";
import type { AgentApprovalRequest, AgentInputRequest } from "../../src/shared/contracts";

function input(conversationId: string, overrides: Partial<AgentInputRequest> = {}): AgentInputRequest {
  return {
    id: `input-${conversationId}`, providerId: "codex", conversationId, runId: "run", turnId: "turn", autoResolutionMs: null,
    questions: [{ id: "q", header: "Choice", question: "Which cache?", isOther: false, isSecret: false, allowMultiple: false,
      options: [{ id: "a", label: "A", description: "First" }] }],
    ...overrides,
  };
}

function inputs(requests: AgentInputRequest[]): ReadonlyMap<string, AgentInputRequest> {
  return new Map(requests.map((request) => [`${request.conversationId}:${request.id}`, request]));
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
    const flags = pendingInteractionFlags([approval("approval")], inputs([
      input("answerable"),
      input("secret-question", { questions: [{ ...input("x").questions[0]!, isSecret: true }] }),
      input("permission", { grantsPermission: true }),
      input("context", { questions: [], conversationContextRequest: {
        requestId: "input-context", targetConversationId: "context", targetTurnId: "turn",
        requestedSourceConversationId: "other", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:05:00.000Z",
      } }),
      input("empty", { questions: [] }),
    ]), ["secret-card"], true);
    expect(flags("approval")).toEqual({ pendingApproval: true, pendingInput: false });
    expect(flags("answerable")).toEqual({ pendingApproval: false, pendingInput: true });
    for (const id of ["secret-question", "permission", "context", "empty", "secret-card"]) {
      expect(flags(id)).toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
    }
    expect(flags("idle")).toEqual({ pendingApproval: false, pendingInput: false });
  });

  it("keeps a user-only request visible when an answerable one waits in the same chat", () => {
    const flags = pendingInteractionFlags([], inputs([input("both"), input("both", { id: "second", grantsPermission: true })]), [], true);
    expect(flags("both")).toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
  });

  it("treats every question as the user's when automatic wakes are off, because no parent is woken to answer", () => {
    const pending = inputs([input("answerable")]);
    expect(pendingInteractionFlags([], pending, [], true)("answerable")).toEqual({ pendingApproval: false, pendingInput: true });
    expect(pendingInteractionFlags([], pending, [], false)("answerable"))
      .toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
  });

  it("treats a question too long to show the parent as the user's", () => {
    const long = "Which cache should replay use? ".repeat(1_200);
    const oversized = input("oversized", { questions: Array.from({ length: 5 }, (_, question) => ({
      ...input("x").questions[0]!, id: `q${question}`, question: long.slice(0, 4_000),
      options: Array.from({ length: 40 }, (_, index) => ({ id: `o${index}`, label: `Option ${index} ${long.slice(0, 900)}`, description: "" })),
    })) });
    expect(Buffer.byteLength(JSON.stringify(oversized))).toBeGreaterThan(5 * 32_768);
    const answerable = input("answerable");
    expect(pendingInteractionFlags([], inputs([answerable]), [], true)("answerable")).toEqual({ pendingApproval: false, pendingInput: true });
    expect(pendingInteractionFlags([], inputs([oversized]), [], true)("oversized"))
      .toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
  });

  it("rolls a subagent's approval or user question up to every ancestor but not a question its parent agent answers", () => {
    const parents = new Map<string, string | null>([
      ["root", null], ["child", "root"], ["grand", "child"], ["answerable", "root"], ["secret-child", "other-root"], ["other-root", null],
    ]);
    const approvals = [approval("grand")];
    const pending = inputs([input("answerable")]);
    const secrets = ["secret-child"];
    const flags = withSubagentRollUp(
      pendingInteractionFlags(approvals, pending, secrets, true),
      pendingInteractionConversationIds(approvals, pending, secrets),
      (id) => parents.get(id) ?? null,
    );
    expect(flags("grand")).toEqual({ pendingApproval: true, pendingInput: false });
    expect(flags("child")).toEqual({ pendingApproval: true, pendingInput: false });
    expect(flags("root")).toEqual({ pendingApproval: true, pendingInput: false });
    expect(flags("answerable")).toEqual({ pendingApproval: false, pendingInput: true });
    expect(flags("other-root")).toEqual({ pendingApproval: false, pendingInput: true, pendingUserInput: true });
    expect(flags("idle")).toEqual({ pendingApproval: false, pendingInput: false });
    const cyclic = withSubagentRollUp(pendingInteractionFlags(approvals, new Map(), [], true), ["grand"], (id) => id === "grand" ? "loop" : "grand");
    expect(cyclic("loop")).toEqual({ pendingApproval: true, pendingInput: false });
    expect(subagentParentId({ relationshipToParent: "subagent", parentConversationId: "root" })).toBe("root");
    expect(subagentParentId({ delegatedFrom: { parentConversationId: "root" } })).toBe("root");
    expect(subagentParentId({ parentConversationId: "fork-source" })).toBeNull();
  });

  it("builds both the snapshot and single-shell pending flags with the same rule", () => {
    const source = readFileSync(resolve("src/server/boot/snapshots.ts"), "utf8");
    expect(source.match(/rolledUpPendingFlags\(/gu)).toHaveLength(2);
    expect(source.match(/store\.appSettings\(\)\.delegationAutomaticWakes,/gu)?.length).toBeGreaterThanOrEqual(2);
    expect(source).not.toMatch(/pendingInput: \[\.\.\.pendingInputs/u);
  });
});
