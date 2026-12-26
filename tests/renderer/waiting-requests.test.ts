import { describe, expect, it } from "vitest";

import type { AgentApprovalRequest, AgentInputRequest, ChatMessage } from "../../src/shared/contracts";
import { approvalSummary, secretSummary } from "../../src/renderer/src/components/status-surface/requestSummaries";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";
import { SECRET_REQUEST_LABEL, type SecretRequestMessage } from "../../src/renderer/src/utils/response-timeline/secretRequests";
import {
  approvalSubject,
  approvalWaitingText,
  inputWaitingText,
  secretWaitingText,
  waitingText,
} from "../../src/renderer/src/utils/waitingRequests";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";

function approval(conversationId: string, overrides: Partial<AgentApprovalRequest>): AgentApprovalRequest {
  return { id: `approval-${conversationId}`, conversationId, title: "", ...overrides } as AgentApprovalRequest;
}

function input(conversationId: string, questions: Array<{ question?: string; header?: string }>): AgentInputRequest {
  return { id: `input-${conversationId}`, conversationId, questions } as AgentInputRequest;
}

function secret(conversationId: string, title: string): SecretRequestMessage {
  return {
    id: `secret-${conversationId}`, conversationId, turnId: "turn", role: "system", content: `Asked for a secret: ${title}`,
    secretRequest: { requestId: `request-${conversationId}`, title, status: "pending" },
  } as ChatMessage as SecretRequestMessage;
}

describe("waiting request text", () => {
  it("shows the command of an approval and falls back to its title", () => {
    expect(approvalWaitingText({ command: "npm run build", title: "Run a command" })).toBe("npm run build");
    expect(approvalWaitingText({ command: "  ", title: "Edit package.json" })).toBe("Edit package.json");
    expect(approvalWaitingText({ command: "", title: "" })).toBeNull();
  });

  it("names an approval the same way in the sidebar row and in the status announcement", () => {
    for (const request of [
      approval(PARENT, { command: "npm run build", title: "Run a command" }),
      approval(PARENT, { command: "  ", title: "Edit package.json" }),
      approval(PARENT, { title: "Grant network access" }),
    ]) {
      expect(approvalSummary(request, null).announcement).toBe(`Approval needed: ${approvalSubject(request)}`);
      expect(approvalWaitingText(request)).toBe(approvalSubject(request));
    }
  });

  it("shows the first question of an input request and falls back to its header", () => {
    expect(inputWaitingText(input(PARENT, [{ question: "Which database?", header: "Database" }, { question: "Second" }])))
      .toBe("Which database?");
    expect(inputWaitingText(input(PARENT, [{ question: "", header: "Database" }]))).toBe("Database");
    expect(inputWaitingText(input(PARENT, []))).toBeNull();
  });

  it("keeps the text on one line and within 160 characters", () => {
    expect(approvalWaitingText({ command: "git commit \\\n  -m 'one'\n\t&& git push", title: "" }))
      .toBe("git commit \\ -m 'one' && git push");
    const long = approvalWaitingText({ command: "x".repeat(400), title: "" });
    expect(long).toHaveLength(160);
    expect(long?.endsWith("…")).toBe(true);
  });

  it("names the request the surface shows first: approvals in arrival order, then the chat's own secret, then its question", () => {
    const store = new PendingInteractionStore();
    const family = [PARENT, CHILD];
    const ask = (request: AgentApprovalRequest) => store.apply({ type: "agent.approval.requested", request });
    store.apply({ type: "agent.input.requested", request: input(CHILD, [{ question: "Which port?" }]) });
    expect(waitingText(store, family)).toBe("Which port?");
    store.apply({ type: "agent.input.requested", request: input(PARENT, [{ question: "Ship it?" }]) });
    expect(waitingText(store, family)).toBe("Ship it?");
    store.apply({ type: "conversation.message.persisted", message: secret(PARENT, "  Deploy\n token ") });
    expect(waitingText(store, family)).toBe("Deploy token");
    ask(approval("other", { command: "ignored" }));
    ask(approval(CHILD, { command: "rm -rf dist" }));
    ask(approval(PARENT, { command: "npm publish" }));
    expect(waitingText(store, family)).toBe("rm -rf dist");
    ask(approval(CHILD, { command: "rm -rf dist" }));
    expect(waitingText(store, family)).toBe("rm -rf dist");
    expect(waitingText(store, [PARENT])).toBe("npm publish");
    expect(waitingText(store, ["none"])).toBeNull();
  });

  it("names a secret the same way in the sidebar row and in the status announcement", () => {
    const message = secret(PARENT, "Deploy token");
    expect(secretSummary(message, true).announcement).toBe(`${SECRET_REQUEST_LABEL}: ${secretWaitingText(message)}`);
    expect(secretWaitingText(message)).toBe("Deploy token");
  });
});
