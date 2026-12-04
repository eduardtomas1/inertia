import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ApprovalRow, approvalDetailRows } from "../../src/renderer/src/components/response-timeline/ApprovalRow";
import type { AgentApprovalDecision, AgentApprovalRequest } from "../../src/shared/contracts";

const approval: AgentApprovalRequest = {
  id: "approval-row-1",
  providerId: "codex",
  conversationId: "conversation-1",
  runId: "run-1",
  turnId: "turn-1",
  kind: "command",
  title: "Approve command",
  detail: "Runs the focused renderer suite.",
  command: "npm test -- approval-row",
  cwd: "/workspace/inertia",
  reason: "Verify the inline approval row.",
  networkScope: { protocol: "https", host: "registry.npmjs.org" },
  permissionRoots: [{ access: "read", path: "/workspace/inertia/src" }],
  availableDecisions: ["approve", "deny", "cancel"],
};

function renderRow(
  request: AgentApprovalRequest = approval,
  onRespond = vi.fn<(request: AgentApprovalRequest, decision: AgentApprovalDecision) => Promise<void>>(async () => undefined),
) {
  render(<ApprovalRow request={request} onRespond={onRespond} />);
  const row = screen.getByRole("group", { name: request.title });
  return { row, onRespond };
}

describe("inline approval row", () => {
  it("names the row by the request, shows the command and status, and describes it by the reason", () => {
    const { row } = renderRow();
    expect(row).toHaveAttribute("data-agent-request-state", "approval");
    expect(row).toHaveAttribute("data-agent-request-kind", "command");
    expect(row).toHaveAccessibleDescription("Verify the inline approval row.");
    expect(within(row).getByText("npm test -- approval-row")).toBeVisible();
    expect(within(row).getByText("Waiting for approval")).toBeVisible();
    expect(within(row).getByText("Command approval:", { exact: false })).toHaveClass("visually-hidden");
    expect(within(row).getByRole("button", { name: "Approve once" })).toBeVisible();
    expect(within(row).getByRole("button", { name: "Deny" })).toBeVisible();
    expect(within(row).getByRole("button", { name: "Cancel turn", hidden: true })).not.toBeVisible();
  });

  it("approves once and denies inline with the provider's decisions", async () => {
    const { row, onRespond } = renderRow();
    await userEvent.click(within(row).getByRole("button", { name: "Approve once" }));
    expect(onRespond).toHaveBeenLastCalledWith(approval, "approve");
    await userEvent.click(within(row).getByRole("button", { name: "Deny" }));
    expect(onRespond).toHaveBeenLastCalledWith(approval, "deny");
  });

  it("does not repeat a detail that only restates the command or the reason", () => {
    for (const detail of [approval.command!, approval.reason!]) {
      const { row } = renderRow({ ...approval, id: `approval-${detail}`, detail });
      expect(within(row).getAllByText(detail, { exact: true })).toHaveLength(1);
      expect(row.querySelector(".approval-row-detail")).toBeNull();
      cleanup();
    }
  });

  it("keeps every detail and Cancel turn one click away behind the details toggle", async () => {
    const { row, onRespond } = renderRow();
    const more = within(row).getByRole("button", { name: "Show approval details" });
    const details = document.getElementById(more.getAttribute("aria-controls")!)!;
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(details).not.toBeVisible();

    await userEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(more).toHaveAccessibleName("Hide approval details");
    expect(row).toHaveAttribute("data-details-open", "true");
    expect(details).toBeVisible();
    expect(within(details).getByText("Command · Approve command")).toBeVisible();
    expect(within(details).getByText("Runs the focused renderer suite.")).toBeVisible();
    expect(within(details).getByText("/workspace/inertia")).toBeVisible();
    expect(within(details).getByText("HTTPS · registry.npmjs.org")).toBeVisible();
    expect(within(details).getByText("read: /workspace/inertia/src")).toBeVisible();

    await userEvent.click(within(details).getByRole("button", { name: "Cancel turn" }));
    expect(onRespond).toHaveBeenLastCalledWith(approval, "cancel");
  });

  it("closes the details with Escape and returns focus to the toggle", async () => {
    const { row } = renderRow();
    const more = within(row).getByRole("button", { name: "Show approval details" });
    await userEvent.click(more);
    const cancel = within(row).getByRole("button", { name: "Cancel turn" });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveFocus();
  });

  it("approves with Ctrl or Cmd+Enter from inside the row only", () => {
    const { row, onRespond } = renderRow();
    const deny = within(row).getByRole("button", { name: "Deny" });
    fireEvent.keyDown(deny, { key: "Enter" });
    fireEvent.keyDown(deny, { key: "Enter", ctrlKey: true, shiftKey: true });
    expect(onRespond).not.toHaveBeenCalled();
    fireEvent.keyDown(deny, { key: "Enter", ctrlKey: true });
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(approval, "approve");
    fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
    expect(onRespond).toHaveBeenCalledOnce();
  });

  it("locks its decisions while an answer is in flight and never auto-focuses an action", async () => {
    let settle: () => void = () => undefined;
    const onRespond = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const { row } = renderRow(approval, onRespond);
    expect(row).not.toContainElement(document.activeElement as HTMLElement);

    await userEvent.click(within(row).getByRole("button", { name: "Approve once" }));
    expect(row).toHaveAttribute("aria-busy", "true");
    expect(within(row).getByRole("button", { name: "Approve once" })).toBeDisabled();
    expect(within(row).getByRole("button", { name: "Deny" })).toBeDisabled();
    await userEvent.click(within(row).getByRole("button", { name: "Deny" }));
    expect(onRespond).toHaveBeenCalledOnce();
    await act(async () => settle());
    expect(row).toHaveAttribute("aria-busy", "false");
  });

  it("offers only the provider's decisions and names title-only requests by their title", () => {
    const fileChange: AgentApprovalRequest = {
      ...approval,
      id: "approval-row-2",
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
    const { row } = renderRow(fileChange);
    expect(within(row).getByText("Edit src/index.ts")).toBeVisible();
    expect(within(row).getByRole("button", { name: "Approve once" })).toBeVisible();
    expect(within(row).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Show approval details" })).toBeNull();
    expect(row).not.toHaveAttribute("aria-describedby");
  });

  it("lists location, network and requested access as labelled facts", () => {
    expect(approvalDetailRows(approval)).toEqual([
      ["Location", "/workspace/inertia"],
      ["Network", "HTTPS · registry.npmjs.org"],
      ["Requested access", "read: /workspace/inertia/src"],
    ]);
    expect(approvalDetailRows({ ...approval, cwd: null, networkScope: null, permissionRoots: [] })).toEqual([]);
  });
});
