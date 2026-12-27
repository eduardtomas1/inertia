import { expect, type Locator, type Page } from "@playwright/test";

import {
  approvalDecision,
  approvalStatus,
  statusAnnouncement,
  statusFact,
  statusItem,
  statusSurface,
} from "./status-surface";

async function expectEscapeCollapsesToToggle(page: Page, item: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(item).toHaveAttribute("data-status-form", "pill");
  await expect(item.locator(".status-toggle")).toBeFocused();
}

export async function verifyQuietLedgerApproval(input: {
  page: Page;
  turn: Locator;
  requestId: string;
  capture: () => Promise<void>;
}): Promise<void> {
  const { page, turn, requestId, capture } = input;
  const row = turn.locator('[data-agent-request-state="approval-row"]');
  await expect(row.getByRole("button", { name: "Review below" })).toBeVisible();
  const approval = approvalStatus(page, requestId);
  await expect(approval).toBeVisible();
  await expect(approval).toHaveAttribute("data-status-form", "panel");
  await expect(statusSurface(page).getByRole("group", { name: "Pending items" })).toContainText("1/2");
  await expect(statusFact(approval, "Action")).toHaveText("Approve the focused renderer verification");
  await expect(approval.getByLabel("Command awaiting approval")).toBeVisible();
  await expect(approvalDecision(approval, "deny")).toHaveText("Decline");
  const approveOnce = approvalDecision(approval, "approve");
  await expect(approveOnce).toHaveText("Approve once");
  await approveOnce.focus();
  await expect(approveOnce).toBeFocused();
  await capture();
  await expectEscapeCollapsesToToggle(page, approval);
  await page.keyboard.press("Enter");
  await expect(approval).toHaveAttribute("data-status-form", "panel");
  await expect(approval.locator('[data-agent-request-decision="deny"]')).toBeFocused();
}

export async function verifyQuietLedgerQuestion(input: {
  page: Page;
  turn: Locator;
  capture: () => Promise<void>;
}): Promise<void> {
  const { page, turn, capture } = input;
  const row = turn.locator('[data-agent-request-state="question-row"]');
  await expect(row).toContainText("Input requested");
  await row.getByRole("button", { name: "Answer below" }).click();
  const question = statusItem(page, "question");
  await expect(question).toBeVisible();
  await expect(question).toHaveAttribute("data-status-form", "panel");
  await expect(statusAnnouncement(page)).toContainText("Claude needs your input");
  await expect(question.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(question).toContainText("Which provider presentation should this fixture preserve?");
  const firstOption = question.getByRole("radio", { name: /Quiet ledger/u });
  await firstOption.focus();
  await expect(firstOption).toBeFocused();
  await expect(firstOption).toBeEnabled();
  await capture();
  await page.keyboard.press("2");
  await expect(question.getByRole("radio", { name: /Expanded work/u })).toBeChecked();
  await expect(question.getByRole("radio", { name: /Expanded work/u })).toBeFocused();
  await expect(question.getByRole("radio", { checked: true })).toHaveCount(1);
  await expectEscapeCollapsesToToggle(page, question);
}
