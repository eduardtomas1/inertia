import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useState } from "react";
import { AboveComposer, ComposerAboveHostProvider, ComposerAboveSlot } from "../../src/renderer/src/components/composer/ComposerAboveSlot";
import { ChildAgentApprovals } from "../../src/renderer/src/components/orchestration/ChildAgentApprovals";
import { approvalAccessLines, approvalDetail, childAgentApprovals } from "../../src/renderer/src/components/orchestration/child-agent-approvals";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import { useConversationProjection } from "../../src/renderer/src/hooks/useConversationProjection";
import { defaultSettings, type AgentApprovalDecision, type AgentApprovalRequest, type AppSnapshot, type ServerEvent } from "../../src/shared/contracts";
import type { DelegatedTaskSummary } from "../../src/shared/orchestration-delegation";
import { PARENT_ID, childId, finished, parentDelegation, summary } from "./delegation-fixtures";

afterEach(cleanup);

function approval(conversationId: string, overrides: Partial<AgentApprovalRequest> = {}): AgentApprovalRequest {
  return {
    id: `request-${conversationId.slice(0, 4)}`,
    providerId: "codex",
    conversationId,
    runId: "run-1",
    turnId: "turn-1",
    kind: "command",
    title: "Run the test suite",
    detail: "Runs the unit tests once; nothing is written.",
    command: "npm test -- --run",
    cwd: null,
    reason: "The supervised command needs your approval before it runs.",
    networkScope: null,
    permissionRoots: [],
    availableDecisions: ["cancel", "deny", "approve"],
    ...overrides,
  };
}

type Respond = (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;

function stack(tasks: DelegatedTaskSummary[], approvals: AgentApprovalRequest[], onRespond: Respond = vi.fn<Respond>().mockResolvedValue(undefined)) {
  return render(
    <DelegationSurfaceProvider conversationId={PARENT_ID} delegation={parentDelegation(tasks)} conversations={undefined}
      run={undefined} openConversation={undefined}>
      <ChildAgentApprovals approvals={approvals} onRespond={onRespond} />
    </DelegationSurfaceProvider>,
  );
}

describe("child agent approvals above the composer", () => {
  it("keeps only approvals that belong to this chat's own subagents, named by their chat title", () => {
    const own = approval(childId(1));
    const elsewhere = approval("99999999-9999-4999-8999-999999999999");
    const parentOwn = approval(PARENT_ID);
    const entries = childAgentApprovals([elsewhere, own, parentOwn], parentDelegation([summary(1), summary(2)]));
    expect(entries).toEqual([{ request: own, childConversationId: childId(1), title: "Child chat 1" }]);
    expect(childAgentApprovals([own], undefined)).toEqual([]);
    expect(childAgentApprovals([], parentDelegation([summary(1)]))).toEqual([]);
  });

  it("falls back to the task title and still answers a child whose task already ended", () => {
    const request = approval(childId(3));
    expect(childAgentApprovals([request], parentDelegation([finished(3, { childTitle: "  " })])))
      .toEqual([{ request, childConversationId: childId(3), title: "Task 3" }]);
  });

  it("lists the reason, location, network and requested access in reading order", () => {
    expect(approvalAccessLines(approval(childId(1), {
      cwd: "/repo",
      networkScope: { host: "registry.npmjs.org", protocol: "https" },
      permissionRoots: [{ access: "write", path: "/repo/dist" }, { access: "read", path: "/repo/src" }],
    }))).toEqual([
      "The supervised command needs your approval before it runs.",
      "Location: /repo",
      "Network: HTTPS · registry.npmjs.org",
      "Requested access: write: /repo/dist · read: /repo/src",
    ]);
    expect(approvalAccessLines(approval(childId(1), { reason: null }))).toEqual([]);
  });

  it("drops a detail that only repeats the command or the reason", () => {
    expect(approvalDetail(approval(childId(1), { detail: "npm test -- --run" }))).toBeNull();
    expect(approvalDetail(approval(childId(1), { detail: "The supervised command needs your approval before it runs." }))).toBeNull();
    expect(approvalDetail(approval(childId(1), { detail: "  " }))).toBeNull();
    expect(approvalDetail(approval(childId(1)))).toBe("Runs the unit tests once; nothing is written.");
  });

  it("renders nothing when no subagent is waiting for approval", () => {
    const view = stack([summary(1)], [approval(PARENT_ID)]);
    expect(view.container).toBeEmptyDOMElement();
  });

  it("shows one card per waiting subagent with the command and only the decisions the request allows", () => {
    stack([summary(1), summary(2)], [
      approval(childId(1)),
      approval(childId(2), { id: "request-two", title: "Write the build output", command: null, availableDecisions: ["deny", "approve"] }),
    ]);
    const group = screen.getByRole("group", { name: "Subagent approvals" });
    const first = within(group).getByRole("region", { name: "Approval from Child chat 1" });
    expect(first).toHaveTextContent(/^Approval needed from Child chat 1Run the test suite/u);
    expect(within(first).getByLabelText("Command awaiting approval")).toHaveTextContent("npm test -- --run");
    expect(within(first).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel turn", "Deny", "Approve once"]);
    const second = within(group).getByRole("region", { name: "Approval from Child chat 2" });
    expect(within(second).queryByLabelText("Command awaiting approval")).toBeNull();
    expect(within(second).getAllByRole("button").map((button) => button.textContent)).toEqual(["Deny", "Approve once"]);
  });

  it("answers the child's own request, holds the card busy until the answer settles and allows only one answer", async () => {
    let settle!: () => void;
    const onRespond = vi.fn<Respond>(() => new Promise<void>((resolve) => { settle = resolve; }));
    const request = approval(childId(1));
    stack([summary(1)], [request], onRespond);
    const card = screen.getByRole("region", { name: "Approval from Child chat 1" });
    fireEvent.click(within(card).getByRole("button", { name: "Approve once" }));
    expect(onRespond).toHaveBeenCalledWith(request, "approve");
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(within(card).getByRole("button", { name: "Deny" })).toBeDisabled();
    fireEvent.click(within(card).getByRole("button", { name: "Deny" }));
    expect(onRespond).toHaveBeenCalledTimes(1);
    settle();
    await waitFor(() => expect(card).toHaveAttribute("aria-busy", "false"));
  });

  it("re-enables the card when the answer fails so it can be retried", async () => {
    const onRespond = vi.fn<Respond>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    stack([summary(1)], [approval(childId(1))], onRespond);
    const card = screen.getByRole("region", { name: "Approval from Child chat 1" });
    fireEvent.click(within(card).getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Deny" })).toBeEnabled());
    fireEvent.click(within(card).getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(onRespond).toHaveBeenCalledTimes(2));
  });

  it("draws the stack with the composer's width and the shared surface tokens", () => {
    const css = readFileSync(join(process.cwd(), "src/renderer/src/components/orchestration/child-agent-approvals.css"), "utf8");
    expect(css).toMatch(/\.child-agent-approvals \{[^}]*width: min\(var\(--composer-max-width\), calc\(100% - 36px\)\);[^}]*max-height: 320px;[^}]*overflow: auto;/u);
    expect(css).toMatch(/\.child-agent-approval \{[^}]*border: 1px solid var\(--line-soft\);[^}]*border-radius: var\(--radius-sm\);[^}]*background: var\(--surface-raised\);/u);
    expect(css).not.toMatch(/box-shadow/u);
  });

  it("seats the stack in the composer's own lane, or inline when no composer is mounted", async () => {
    function Region({ withComposer }: { withComposer: boolean }) {
      const [host, setHost] = useState<HTMLElement | null>(null);
      return (
        <div className="composer-region">
          <AboveComposer host={withComposer ? host : null}><p>Stack</p></AboveComposer>
          {withComposer && (
            <ComposerAboveHostProvider register={setHost} active>
              <div className="composer-shell"><ComposerAboveSlot /><section className="composer" /></div>
            </ComposerAboveHostProvider>
          )}
        </div>
      );
    }
    const view = render(<Region withComposer />);
    await waitFor(() => expect(view.container.querySelector(".composer-shell > .composer-above-slot")).toHaveTextContent("Stack"));
    expect(view.container.querySelector(".composer-shell")?.firstElementChild).toHaveClass("composer-above-slot");
    view.rerender(<Region withComposer={false} />);
    expect(view.container.querySelector(".composer-above-slot")).toBeNull();
    expect(view.container.querySelector(".composer-region > p")).toHaveTextContent("Stack");
  });

  it("renders no lane outside a composer host or while nothing waits above the composer", () => {
    const view = render(<ComposerAboveSlot />);
    expect(view.container).toBeEmptyDOMElement();
    const register = vi.fn();
    view.rerender(<ComposerAboveHostProvider register={register} active={false}><ComposerAboveSlot /></ComposerAboveHostProvider>);
    expect(view.container).toBeEmptyDOMElement();
    expect(register).not.toHaveBeenCalledWith(expect.any(HTMLElement));
  });
});

describe("the parent chat's projection", () => {
  it("keeps the open chat's approvals to itself while handing every pending approval to the stack", () => {
    const listeners = new Set<(event: ServerEvent) => void>();
    const emit = (event: ServerEvent) => act(() => { for (const listener of listeners) listener(event); });
    const snapshot: AppSnapshot = { projects: [], conversations: [], providers: [], backendProfiles: [], backendDefaults: [],
      runs: [], activeProjectId: null, activeConversationId: null, settings: { ...defaultSettings } };
    const options = {
      snapshot, status: "offline" as const, request: vi.fn().mockResolvedValue({ type: "request.ok", requestId: "ok" }),
      targetConversationId: PARENT_ID, enabled: true, autoOpenPlan: false, onOpenPlan: vi.fn(), onTerminal: vi.fn(),
      subscribe: (listener: (event: ServerEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    };
    const hook = renderHook(() => useConversationProjection(options));
    const child = approval(childId(1));
    const other = approval(childId(2), { id: "request-other" });
    emit({ type: "agent.approval.requested", request: child });
    emit({ type: "agent.approval.requested", request: other });
    expect(hook.result.current.pendingApprovals).toEqual([]);
    expect(hook.result.current.allPendingApprovals).toEqual([child, other]);
    emit({ type: "agent.approval.resolved", conversationId: child.conversationId, runId: child.runId, turnId: child.turnId,
      requestId: child.id, decision: "approve" });
    expect(hook.result.current.allPendingApprovals).toEqual([other]);
  });
});
