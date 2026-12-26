import { describe, expect, it } from "vitest";

import type { AgentApprovalRequest, AgentInputRequest } from "../../src/shared/contracts";
import { approvalSummary } from "../../src/renderer/src/components/status-surface/requestSummaries";
import {
  approvalSubject,
  approvalWaitingText,
  inputWaitingText,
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

describe("waiting request text", () => {
  it("shows the command of an approval and falls back to its title", () => {
    expect(approvalWaitingText({ command: "npm run build", title: "Run a command" })).toBe("npm run build");
    expect(approvalWaitingText({ command: "  ", title: "Edit package.json" })).toBe("Edit package.json");
    expect(approvalWaitingText({ command: "", title: "" })).toBeNull();
  });

  it("names an approval the same way in the sidebar row and in the status surface", () => {
    for (const request of [
      approval(PARENT, { command: "npm run build", title: "Run a command" }),
      approval(PARENT, { command: "  ", title: "Edit package.json" }),
      approval(PARENT, { title: "Grant network access" }),
    ]) {
      expect(approvalSummary(request, null).detail).toBe(approvalSubject(request));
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

  it("answers for the listed chat first, then its delegated children, approvals before questions", () => {
    const source = {
      approvals: () => [approval(CHILD, { command: "rm -rf dist" }), approval("other", { command: "ignored" })],
      inputs: () => [input(PARENT, [{ question: "Ship it?" }])],
    };
    expect(waitingText(source, [PARENT, CHILD])).toBe("rm -rf dist");
    expect(waitingText(source, [PARENT])).toBe("Ship it?");
    expect(waitingText(source, ["none"])).toBeNull();
    expect(waitingText({
      approvals: () => [approval(CHILD, { command: "child" }), approval(PARENT, { command: "parent" })],
      inputs: () => [],
    }, [PARENT, CHILD])).toBe("parent");
  });
});
