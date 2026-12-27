import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { childAgentApprovals } from "../../src/renderer/src/components/orchestration/child-agent-approvals";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import { ApprovalRow } from "../../src/renderer/src/components/response-timeline/ApprovalRow";
import { ApprovalStatus } from "../../src/renderer/src/components/status-surface/ApprovalStatus";
import { approvalFacts, approvalReason } from "../../src/renderer/src/components/status-surface/approvalPresentation";
import { RequestStatuses } from "../../src/renderer/src/components/status-surface/RequestStatuses";
import { STATUS_ANSWER_WAIT_MS, StatusItem } from "../../src/renderer/src/components/status-surface/StatusSurface";
import { useConversationProjection } from "../../src/renderer/src/hooks/useConversationProjection";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";
import { defaultSettings, type AgentApprovalDecision, type AgentApprovalRequest, type AppSnapshot, type ConversationShell, type ServerEvent } from "../../src/shared/contracts";
import { COMMAND_APPROVAL_TITLE, RUNNING_COMMAND_INPUT_TITLE } from "../../src/shared/approval-titles";
import type { DelegatedTaskSummary } from "../../src/shared/orchestration-delegation";
import { PARENT_ID, childId, finished, parentDelegation, summary } from "./delegation-fixtures";
import {
  ChatHarness,
  StatusHarness,
  queryStatusItem,
  statusAnnouncement,
  statusAnnouncements,
  statusItem,
  statusPanel,
  statusPanelBody,
  statusPanelFooter,
} from "./support/status-surface";

type Respond = (request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>;

const approval: AgentApprovalRequest = {
  id: "approval-1",
  providerId: "codex",
  conversationId: PARENT_ID,
  runId: "run-1",
  turnId: "turn-1",
  kind: "command",
  title: "Approve command",
  detail: "Runs the focused renderer suite.",
  command: "npm test -- approval-status",
  cwd: "/workspace/inertia",
  reason: "Verify the approval panel.",
  networkScope: { protocol: "https", host: "registry.npmjs.org" },
  permissionRoots: [{ access: "read", path: "/workspace/inertia/src" }],
  availableDecisions: ["approve", "deny", "cancel"],
};

function arm(): void {
  act(() => { vi.advanceTimersByTime(STATUS_ANSWER_WAIT_MS); });
}

function renderApproval(
  request: AgentApprovalRequest = approval,
  onRespond: Respond = vi.fn<Respond>(async () => undefined),
  onReturnFocus?: () => void,
) {
  render(<StatusHarness onReturnFocus={onReturnFocus}><ApprovalStatus request={request} onRespond={onRespond} /></StatusHarness>);
  return { item: statusItem(), panel: statusPanel(), onRespond };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("approval status", () => {
  it("opens as a panel with the command and one reason under it, says nothing twice, and leaves focus where it was", () => {
    const { item, panel } = renderApproval();
    expect(item).toHaveAttribute("data-status-kind", "approval");
    expect(item).toHaveAttribute("data-status-tone", "approval");
    expect(item).toHaveAttribute("data-status-form", "panel");
    expect(item).toHaveAttribute("data-agent-request-state", "approval");
    expect(item).toHaveAttribute("data-agent-request-kind", "command");
    expect(item).toHaveAttribute("data-agent-request-id", "approval-1");
    expect(item).toHaveAccessibleName("Approval needed");
    expect(within(item).getByRole("button", { name: /Approval needed/u })).toHaveAttribute("aria-expanded", "true");
    expect(within(panel).queryByRole("heading")).toBeNull();
    expect(item).not.toHaveTextContent(/Command approval|Command ·|Approve command/u);
    expect(within(item).getAllByText("npm test -- approval-status")).toHaveLength(1);
    expect(within(panel).getByLabelText("Command awaiting approval")).toHaveTextContent("npm test -- approval-status");
    expect(panel.querySelector(".status-approval")).toHaveAccessibleDescription("Verify the approval panel.");
    expect(within(panel).getByRole("button", { name: "Approve once" })).toBeVisible();
    expect(within(panel).getByRole("button", { name: "Decline" })).toBeVisible();
    expect(within(panel).queryByText("Cancel turn")).toBeNull();
    expect(item).not.toContainElement(document.activeElement as HTMLElement);
    expect(statusAnnouncement()).toBe("Approval needed: npm test -- approval-status");
    expect(statusAnnouncement("assertive")).toBe("");
  });

  it("holds every decision for a moment after the panel appears, so a key already on its way cannot approve", () => {
    const { panel, onRespond } = renderApproval();
    const approve = within(panel).getByRole("button", { name: "Approve once" });
    const decline = within(panel).getByRole("button", { name: "Decline" });
    expect(approve).toHaveAttribute("aria-disabled", "true");
    expect(decline).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(approve);
    fireEvent.keyDown(approve, { key: "Enter", metaKey: true });
    act(() => { vi.advanceTimersByTime(STATUS_ANSWER_WAIT_MS - 1); });
    fireEvent.click(approve);
    expect(onRespond).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1); });
    expect(approve).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(approve);
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(approval, "approve");
  });

  it("approves once and declines with the provider's decisions", async () => {
    const { panel, onRespond } = renderApproval();
    arm();
    await act(async () => { fireEvent.click(within(panel).getByRole("button", { name: "Approve once" })); });
    expect(onRespond).toHaveBeenLastCalledWith(approval, "approve");
    await act(async () => { fireEvent.click(within(panel).getByRole("button", { name: "Decline" })); });
    expect(onRespond).toHaveBeenLastCalledWith(approval, "deny");
  });

  it("does not repeat a detail that only restates the command or the reason", () => {
    for (const detail of [approval.command!, approval.reason!]) {
      const { panel } = renderApproval({ ...approval, id: `approval-${detail}`, detail });
      expect(within(panel).getAllByText(detail, { exact: true })).toHaveLength(1);
      cleanup();
    }
    expect(approvalReason(approval)).toBe("Verify the approval panel.");
    expect(approvalReason({ ...approval, reason: null })).toBe("Runs the focused renderer suite.");
    expect(approvalReason({ ...approval, reason: null, detail: "  " })).toBeNull();
    expect(approvalReason({ ...approval, reason: null, detail: approval.command })).toBeNull();
  });

  it("shows the folder, access and network before anything can be approved, with no extra click", () => {
    const { panel } = renderApproval();
    const facts = statusPanelBody().querySelector(".status-approval > .status-panel-facts")!;
    expect(facts).toBeVisible();
    expect([...facts.children].map((cell) => cell.textContent)).toEqual([
      "Folder",
      "/workspace/inertia",
      "Access",
      "Read /workspace/inertia/src",
      "Network",
      "HTTPS · registry.npmjs.org",
      "Details",
      "Runs the focused renderer suite.",
    ]);
    expect(within(panel).getByRole("button", { name: "Approve once" })).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps the decisions in the panel's footer, outside the part that scrolls with a long command", () => {
    renderApproval({ ...approval, command: Array.from({ length: 80 }, (_, line) => `step-${line}`).join(" && \\\n") });
    expect(within(statusPanelBody()).getByLabelText("Command awaiting approval")).toBeInTheDocument();
    expect(within(statusPanelBody()).queryByRole("button", { name: /Approve once|Decline|More decisions/u })).toBeNull();
    expect(within(statusPanelFooter()).getAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label")))
      .toEqual(["Decline", "Approve once", "More decisions"]);
  });

  it("keeps Cancel turn in the menu after the two decisions, held by the same guard", async () => {
    const { panel, onRespond } = renderApproval();
    const more = within(panel).getByRole("button", { name: "More decisions" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    const menu = within(panel).getByRole("menu", { name: "More decisions" });
    const cancel = within(menu).getByRole("menuitem", { name: "Cancel turn" });
    expect(within(menu).getAllByRole("menuitem")).toEqual([cancel]);
    expect(cancel).toHaveFocus();
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(cancel);
    expect(onRespond).not.toHaveBeenCalled();

    arm();
    await act(async () => { fireEvent.click(cancel); });
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(approval, "cancel");
    expect(within(panel).queryByRole("menu")).toBeNull();
  });

  it("closes one level per Escape: the menu, then the panel, then back to the composer", async () => {
    const onReturnFocus = vi.fn();
    const { item, panel } = renderApproval(approval, vi.fn<Respond>(async () => undefined), onReturnFocus);
    const more = within(panel).getByRole("button", { name: "More decisions" });
    fireEvent.click(more);

    fireEvent.keyDown(within(panel).getByRole("menuitem", { name: "Cancel turn" }), { key: "Escape" });
    expect(within(panel).queryByRole("menu")).toBeNull();
    await act(async () => { await new Promise((resolve) => window.requestAnimationFrame(resolve)); });
    expect(more).toHaveFocus();
    expect(item).toHaveAttribute("data-status-form", "panel");

    fireEvent.keyDown(more, { key: "Escape" });
    const toggle = within(item).getByRole("button", { name: /Approval needed/u });
    expect(item).toHaveAttribute("data-status-form", "pill");
    expect(toggle).toHaveFocus();
    expect(onReturnFocus).not.toHaveBeenCalled();

    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(onReturnFocus).toHaveBeenCalledOnce();
  });

  it("collapses to the pill with Escape, keeps focus on its toggle, and hands focus back to the composer on a second Escape", () => {
    const onReturnFocus = vi.fn();
    const { item, panel } = renderApproval(approval, vi.fn<Respond>(async () => undefined), onReturnFocus);
    const decline = within(panel).getByRole("button", { name: "Decline" });
    decline.focus();
    fireEvent.keyDown(decline, { key: "Escape" });
    const toggle = within(item).getByRole("button", { name: /Approval needed/u });
    expect(item).toHaveAttribute("data-status-form", "pill");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    expect(panel).not.toBeVisible();
    expect(item.querySelector(".status-detail")).toHaveTextContent("npm test -- approval-status");
    expect(onReturnFocus).not.toHaveBeenCalled();

    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(onReturnFocus).toHaveBeenCalledOnce();
  });

  it("moves focus to Decline, never to Approve, when the person opens the panel", () => {
    const { item, panel } = renderApproval();
    const toggle = within(item).getByRole("button", { name: /Approval needed/u });
    fireEvent.click(toggle);
    expect(item).toHaveAttribute("data-status-form", "pill");
    fireEvent.click(toggle);
    expect(item).toHaveAttribute("data-status-form", "panel");
    expect(within(panel).getByRole("button", { name: "Decline" })).toHaveFocus();
  });

  it("approves with Ctrl or Cmd+Enter from inside the open panel only", () => {
    const { item, panel, onRespond } = renderApproval();
    arm();
    const decline = within(panel).getByRole("button", { name: "Decline" });
    fireEvent.keyDown(decline, { key: "Enter" });
    fireEvent.keyDown(decline, { key: "Enter", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
    const toggle = within(item).getByRole("button", { name: /Approval needed/u });
    fireEvent.click(toggle);
    fireEvent.keyDown(toggle, { key: "Enter", metaKey: true });
    expect(onRespond).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    fireEvent.keyDown(within(panel).getByRole("button", { name: "Approve once" }), { key: "Enter", ctrlKey: true });
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(approval, "approve");
  });

  it("ignores Ctrl or Cmd+Enter while another decision or its menu has focus", () => {
    const { panel, onRespond } = renderApproval();
    arm();
    const more = within(panel).getByRole("button", { name: "More decisions" });
    fireEvent.keyDown(within(panel).getByRole("button", { name: "Decline" }), { key: "Enter", metaKey: true });
    fireEvent.keyDown(more, { key: "Enter", metaKey: true });
    fireEvent.click(more);
    const cancel = within(panel).getByRole("menuitem", { name: "Cancel turn" });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: "Enter", metaKey: true });
    fireEvent.keyDown(cancel, { key: "Enter", ctrlKey: true });
    expect(onRespond).not.toHaveBeenCalled();
  });

  it("locks its decisions while an answer is in flight", async () => {
    let settle: () => void = () => undefined;
    const onRespond = vi.fn<Respond>(() => new Promise<void>((resolve) => { settle = resolve; }));
    const { item, panel } = renderApproval(approval, onRespond);
    arm();
    fireEvent.click(within(panel).getByRole("button", { name: "Approve once" }));
    expect(item).toHaveAttribute("aria-busy", "true");
    expect(within(panel).getByRole("button", { name: "Approve once" })).toHaveAttribute("aria-disabled", "true");
    expect(within(panel).getByRole("button", { name: "Decline" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(panel).getByRole("button", { name: "Decline" }));
    expect(onRespond).toHaveBeenCalledOnce();
    await act(async () => settle());
    expect(item).not.toHaveAttribute("aria-busy");
    expect(within(panel).getByRole("button", { name: "Decline" })).toHaveAttribute("aria-disabled", "false");
  });

  it("offers only the provider's decisions and names title-only requests by their title", () => {
    const fileChange: AgentApprovalRequest = {
      ...approval,
      id: "approval-2",
      kind: "file-change",
      title: "Edit src/index.ts",
      command: null,
      detail: null,
      reason: null,
      cwd: null,
      networkScope: null,
      permissionRoots: [],
      availableDecisions: ["approve"],
    };
    const { item, panel } = renderApproval(fileChange);
    expect(within(item).getAllByText("Edit src/index.ts")).toEqual([within(panel).getByText("Edit src/index.ts")]);
    expect(within(panel).getByRole("button", { name: "Approve once" })).toBeVisible();
    expect(within(panel).queryByRole("button", { name: "Decline" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "More decisions" })).toBeNull();
    expect(panel.querySelector(".status-approval")).not.toHaveAttribute("aria-describedby");
  });

  it("lists what approving would grant as labelled facts", () => {
    expect(approvalFacts(approval, null)).toEqual([
      ["Folder", "/workspace/inertia"],
      ["Access", "Read /workspace/inertia/src"],
      ["Network", "HTTPS · registry.npmjs.org"],
      ["Details", "Runs the focused renderer suite."],
    ]);
    expect(approvalFacts({
      ...approval,
      detail: null,
      permissionRoots: [{ access: "read", path: "/a" }, { access: "write", path: "/workspace/inertia" }],
      networkScope: null,
    }, "Child chat 1")).toEqual([["Subagent", "Child chat 1"], ["Access", "Read /a\nWrite /workspace/inertia"]]);
    expect(approvalFacts({ ...approval, cwd: null, detail: approval.command, networkScope: null, permissionRoots: [] }, null)).toEqual([]);
  });

  it("shows the title of a command when it says more than the command, the reason and the other facts", () => {
    const { panel } = renderApproval({ ...approval, title: "Approve the focused renderer verification" });
    expect(within(panel).getAllByText("Approve the focused renderer verification")).toHaveLength(1);
    const action = (title: string, change: Partial<AgentApprovalRequest> = {}, source: string | null = null): string | undefined =>
      approvalFacts({ ...approval, title, ...change }, source).find(([label]) => label === "Action")?.[1];
    expect(action("Run the migration verification")).toBe("Run the migration verification");
    expect(action("Run npm test -- approval-status before the release")).toBe("Run npm test -- approval-status before the release");
    for (const title of [
      COMMAND_APPROVAL_TITLE,
      "Run a command",
      "Claude wants to use Bash",
      "Claude wants to run a shell command",
      "Grok requested permission",
      "npm test -- approval-status",
      "Run: npm test -- approval-status",
      "Claude wants to run `npm test -- approval-status`",
      "Claude wants to run npm test -- app…",
      "Verify the approval panel",
      "Runs the focused renderer suite.",
      " ",
    ]) expect(action(title), title).toBeUndefined();
    expect(action("Fix the parser", {}, "Fix the parser")).toBeUndefined();
    expect(action("Edit src/index.ts", { command: null })).toBeUndefined();
  });

  it("says when approving would type into a command that already runs", () => {
    const facts = approvalFacts({ ...approval, title: RUNNING_COMMAND_INPUT_TITLE }, null);
    expect(facts[0]).toEqual(["Action", RUNNING_COMMAND_INPUT_TITLE]);
    expect(approvalFacts({ ...approval, title: RUNNING_COMMAND_INPUT_TITLE, command: "input" }, null)[0]).toEqual(["Action", RUNNING_COMMAND_INPUT_TITLE]);
  });
});

describe("an approval that is not the item being shown", () => {
  function Pending({ onRespond }: { onRespond: Respond }): React.JSX.Element {
    return (
      <StatusHarness>
        <ApprovalStatus request={approval} onRespond={onRespond} />
        <StatusItem id="limit" kind="limit" icon={<i />} title="Usage limit reached" />
      </StatusHarness>
    );
  }

  function step(): void {
    fireEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
  }

  it("keeps an answer in flight while the person looks at another item, and never sends a second one", async () => {
    let settle: () => void = () => undefined;
    const onRespond = vi.fn<Respond>(() => new Promise<void>((resolve) => { settle = resolve; }));
    render(<Pending onRespond={onRespond} />);
    arm();
    fireEvent.click(within(statusPanel()).getByRole("button", { name: "Approve once" }));
    expect(onRespond).toHaveBeenCalledOnce();

    step();
    expect(statusItem()).toHaveAccessibleName("Usage limit reached");
    step();
    arm();
    expect(statusItem()).toHaveAttribute("aria-busy", "true");
    const approve = within(statusPanel()).getByRole("button", { name: "Approve once" });
    expect(approve).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(approve);
    fireEvent.click(within(statusPanel()).getByRole("button", { name: "Decline" }));
    fireEvent.keyDown(approve, { key: "Enter", metaKey: true });
    expect(onRespond).toHaveBeenCalledOnce();

    await act(async () => settle());
    expect(statusItem()).not.toHaveAttribute("aria-busy");
    expect(approve).toHaveAttribute("aria-disabled", "false");
  });

  it("holds the decisions again each time the approval comes back into view", () => {
    const onRespond = vi.fn<Respond>(async () => undefined);
    render(<Pending onRespond={onRespond} />);
    arm();

    step();
    step();
    const approve = within(statusPanel()).getByRole("button", { name: "Approve once" });
    expect(approve).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(approve);
    expect(onRespond).not.toHaveBeenCalled();
    arm();
    fireEvent.click(approve);
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(approval, "approve");
  });
});

describe("approval focus", () => {
  function Chat({ pending, onRespond, outside }: { pending: boolean; onRespond: Respond; outside?: React.ReactNode }): React.JSX.Element {
    return (
      <ChatHarness outside={outside}>
        {pending && <ApprovalStatus request={approval} onRespond={onRespond} />}
      </ChatHarness>
    );
  }

  it("moves focus to the composer once an approval is answered and its panel leaves", async () => {
    const onRespond = vi.fn<Respond>(async () => undefined);
    const view = render(<Chat pending onRespond={onRespond} />);
    arm();
    const approve = within(statusPanel()).getByRole("button", { name: "Approve once" });
    approve.focus();
    await act(async () => { fireEvent.click(approve); });
    view.rerender(<Chat pending={false} onRespond={onRespond} />);
    expect(queryStatusItem()).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  });

  it("leaves focus alone when the person moved on before the answer was accepted", async () => {
    let accept!: () => void;
    const onRespond = vi.fn<Respond>(() => new Promise<void>((resolve) => { accept = resolve; }));
    render(<Chat pending onRespond={onRespond} outside={<button type="button">Open settings</button>} />);
    arm();
    const approve = within(statusPanel()).getByRole("button", { name: "Approve once" });
    approve.focus();
    fireEvent.click(approve);
    screen.getByRole("button", { name: "Open settings" }).focus();
    await act(async () => accept());
    expect(screen.getByRole("button", { name: "Open settings" })).toHaveFocus();
  });

  it("keeps focus on the decision and lets it be retried when an answer is refused", async () => {
    const onRespond = vi.fn<Respond>().mockRejectedValueOnce(new Error("The request already ended.")).mockResolvedValue(undefined);
    render(<Chat pending onRespond={onRespond} />);
    arm();
    const approve = within(statusPanel()).getByRole("button", { name: "Approve once" });
    approve.focus();
    await act(async () => { fireEvent.click(approve); });
    expect(onRespond).toHaveBeenCalledOnce();
    expect(approve).toHaveAttribute("aria-disabled", "false");
    expect(approve).toHaveFocus();
    await act(async () => { fireEvent.click(approve); });
    expect(onRespond).toHaveBeenCalledTimes(2);
  });
});

describe("approval pointer in the transcript", () => {
  it("leaves a quiet row that names the request and opens its panel below without offering a decision", () => {
    render(
      <StatusHarness>
        <ApprovalRow request={approval} />
        <ApprovalStatus request={approval} onRespond={vi.fn<Respond>(async () => undefined)} />
      </StatusHarness>,
    );
    const row = screen.getByRole("group", { name: "Approve command" });
    expect(row).toHaveAttribute("data-agent-request-state", "approval-row");
    expect(row).toHaveAttribute("data-agent-request-kind", "command");
    expect(within(row).getByText("Command approval")).toBeVisible();
    expect(within(row).getByText("npm test -- approval-status")).toBeVisible();
    expect(within(row).getAllByRole("button").map((button) => button.textContent)).toEqual(["Review below"]);

    fireEvent.click(within(statusItem()).getByRole("button", { name: /Approval needed/u }));
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    fireEvent.click(within(row).getByRole("button", { name: "Review below" }));
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(within(statusPanel()).getByRole("button", { name: "Decline" })).toHaveFocus();
  });
});

function childApproval(conversationId: string, overrides: Partial<AgentApprovalRequest> = {}): AgentApprovalRequest {
  return {
    ...approval,
    id: `request-${conversationId.slice(0, 4)}`,
    conversationId,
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

function renderStatuses(
  tasks: DelegatedTaskSummary[],
  approvals: AgentApprovalRequest[],
  onRespond: Respond = vi.fn<Respond>().mockResolvedValue(undefined),
) {
  return render(
    <DelegationSurfaceProvider conversationId={PARENT_ID} delegation={parentDelegation(tasks)} conversations={undefined}
      run={undefined} openConversation={undefined}>
      <StatusHarness>
        <RequestStatuses
          conversationId={PARENT_ID}
          approvals={approvals}
          questions={[]}
          surfaceQuestionIds={new Set()}
          secret={null}
          onRespondToApproval={onRespond}
          onRespondToInput={async () => undefined}
          onReveal={() => undefined}
        />
      </StatusHarness>
    </DelegationSurfaceProvider>,
  );
}

describe("subagent approvals", () => {
  it("keeps only approvals that belong to this chat's own subagents, named by their chat title", () => {
    const own = childApproval(childId(1));
    const elsewhere = childApproval("99999999-9999-4999-8999-999999999999");
    const parentOwn = childApproval(PARENT_ID);
    const entries = childAgentApprovals([elsewhere, own, parentOwn], parentDelegation([summary(1), summary(2)]));
    expect(entries).toEqual([{ request: own, childConversationId: childId(1), title: "Child chat 1" }]);
    expect(childAgentApprovals([own], undefined)).toEqual([]);
    expect(childAgentApprovals([], parentDelegation([summary(1)]))).toEqual([]);
  });

  it("falls back to the task title and still answers a child whose task already ended", () => {
    const request = childApproval(childId(3));
    expect(childAgentApprovals([request], parentDelegation([finished(3, { childTitle: "  " })])))
      .toEqual([{ request, childConversationId: childId(3), title: "Task 3" }]);
  });

  it("shows nothing when neither the chat nor a subagent is waiting for approval", () => {
    renderStatuses([summary(1)], [childApproval("99999999-9999-4999-8999-999999999999")]);
    expect(queryStatusItem()).toBeNull();
  });

  it("presents each waiting subagent in the same surface, named by its chat, in the order the requests arrived", () => {
    const own = childApproval(PARENT_ID, { id: "request-own", command: "git status" });
    const first = childApproval(childId(1));
    const second = childApproval(childId(2), { id: "request-two", title: "Write the build output", command: null, availableDecisions: ["deny", "approve"] });
    renderStatuses([summary(1), summary(2)], [own, first, second]);

    expect(statusItem()).toHaveAccessibleName("Approval needed");
    expect(statusItem()).toHaveAttribute("data-agent-request-id", "request-own");
    expect(statusItem()).not.toHaveAttribute("data-child-conversation-id");
    expect(within(statusItem()).getByText("Item 1 of 3")).toBeInTheDocument();

    fireEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
    expect(statusItem()).toHaveAccessibleName("Subagent approval needed");
    expect(statusItem()).toHaveAttribute("data-child-conversation-id", childId(1));
    expect(statusPanelBody().querySelector(".status-panel-facts")).toHaveTextContent("SubagentChild chat 1");
    expect(within(statusPanel()).getByLabelText("Command awaiting approval")).toHaveTextContent("npm test -- --run");
    expect(statusAnnouncements()).toEqual([
      "Approval needed: git status",
      "Subagent approval needed from Child chat 1: npm test -- --run",
      "Subagent approval needed from Child chat 2: Write the build output",
      "Item 2 of 3. Subagent approval needed from Child chat 1: npm test -- --run",
    ]);
    expect(within(statusPanel()).getAllByRole("button", { hidden: true }).map((button) => button.textContent || button.getAttribute("aria-label")))
      .toEqual(["Decline", "Approve once", "More decisions"]);

    fireEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
    expect(statusItem()).toHaveAttribute("data-child-conversation-id", childId(2));
    expect(within(statusPanel()).queryByLabelText("Command awaiting approval")).toBeNull();
    expect(within(statusPanel()).getByText("Write the build output")).toBeVisible();
    expect(within(statusPanel()).queryByRole("button", { name: "More decisions" })).toBeNull();
  });

  it("shows what a subagent's approval would grant before it can be approved", () => {
    const request = childApproval(childId(1), {
      permissionRoots: [{ access: "write", path: "/workspace/inertia/out" }],
      networkScope: { protocol: "https", host: "example.com" },
    });
    renderStatuses([summary(1)], [request]);
    const facts = statusPanelBody().querySelector(".status-approval > .status-panel-facts")!;
    expect(facts).toBeVisible();
    expect(facts).toHaveTextContent("AccessWrite /workspace/inertia/outNetworkHTTPS · example.com");
  });

  it("answers the subagent's own request and can be retried when the answer fails", async () => {
    const onRespond = vi.fn<Respond>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const request = childApproval(childId(1));
    renderStatuses([summary(1)], [request], onRespond);
    arm();
    const decline = within(statusPanel()).getByRole("button", { name: "Decline" });
    await act(async () => { fireEvent.click(decline); });
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, "deny");
    expect(decline).toHaveAttribute("aria-disabled", "false");
    await act(async () => { fireEvent.click(decline); });
    expect(onRespond).toHaveBeenCalledTimes(2);
  });
});

describe("the parent chat's projection", () => {
  it("hands the surface the chat's own approvals and its subagents' in arrival order, and nobody else's", async () => {
    const pendingInteractions = new PendingInteractionStore();
    const emit = (event: ServerEvent) => act(() => { pendingInteractions.apply(event); });
    const parent = { id: PARENT_ID, projectId: "project-1", status: "running", latestTurn: null, archivedAt: null } as unknown as ConversationShell;
    const snapshot: AppSnapshot = { projects: [], conversations: [parent], providers: [], backendProfiles: [], backendDefaults: [],
      runs: [], activeProjectId: null, activeConversationId: null, settings: { ...defaultSettings } };
    const detail = { conversation: parent, agentTurns: [], turnGitArtifacts: [], messages: [], activities: [], subagents: [],
      reasonings: [], usage: [], plans: [], goals: [], checkpoints: [], reviewSummaries: [], reviewStates: [], reviewNotes: [],
      delegation: parentDelegation([summary(1)]) };
    const options = {
      snapshot, status: "online" as const, pendingInteractions, subscribe: () => () => undefined,
      request: vi.fn(async (command: { type: string }) => (command.type === "conversation.detail.load"
        ? { type: "request.result", requestId: "detail", result: { kind: "conversation.detail", conversationId: PARENT_ID, state: "ready", detail } }
        : { type: "request.ok", requestId: "ok" }) as unknown as ServerEvent),
      targetConversationId: PARENT_ID, enabled: true, autoOpenPlan: false, onOpenPlan: vi.fn(), onTerminal: vi.fn(),
    };
    let renders = 0;
    const hook = renderHook(() => { renders += 1; return useConversationProjection(options); });
    await act(async () => undefined);
    expect(hook.result.current.detail?.delegation).toBeDefined();
    const child = childApproval(childId(1));
    const own = childApproval(PARENT_ID, { id: "request-own" });
    emit({ type: "agent.approval.requested", request: child });
    emit({ type: "agent.approval.requested", request: own });
    expect(hook.result.current.pendingApprovals).toEqual([child, own]);

    const settled = renders;
    emit({ type: "agent.approval.requested", request: childApproval(childId(2), { id: "request-other" }) });
    expect(renders).toBe(settled);
    expect(hook.result.current.pendingApprovals).toEqual([child, own]);

    emit({ type: "agent.approval.resolved", conversationId: child.conversationId, runId: child.runId, turnId: child.turnId,
      requestId: child.id, decision: "approve" });
    expect(hook.result.current.pendingApprovals).toEqual([own]);
  });
});
