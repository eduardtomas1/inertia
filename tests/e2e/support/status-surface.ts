import { expect, type Locator, type Page } from "@playwright/test";

type StatusScope = Pick<Page, "locator">;

export type StatusKind =
  | "connection"
  | "approval"
  | "secret"
  | "question"
  | "error"
  | "limit"
  | "silent"
  | "route"
  | "notice"
  | "activity"
  | "working"
  | "routine";

export type ApprovalDecision = "approve" | "deny" | "cancel";

export function statusSurface(scope: StatusScope): Locator {
  return scope.locator("[data-status-surface]");
}

export function statusItem(scope: StatusScope, kind?: StatusKind): Locator {
  return statusSurface(scope).locator(kind ? `.status-item[data-status-kind="${kind}"]` : ".status-item");
}

export function statusTitle(item: Locator): Locator {
  return item.locator(".status-title");
}

export function statusDetail(item: Locator): Locator {
  return item.locator(".status-detail");
}

export function statusPanel(item: Locator): Locator {
  return item.locator(".status-panel");
}

export function statusFact(item: Locator, label: string): Locator {
  return item.locator(`.status-panel-facts dt:text-is("${label}") + dd`);
}

export function statusAnnouncement(scope: StatusScope, politeness: "polite" | "assertive" = "polite"): Locator {
  return statusSurface(scope).locator(`[aria-live="${politeness}"]`);
}

export async function setStatusExpanded(item: Locator, expanded: boolean): Promise<void> {
  const toggle = item.locator(".status-toggle");
  if ((await toggle.getAttribute("aria-expanded")) !== String(expanded)) await toggle.click();
  await expect(item).toHaveAttribute("data-status-form", expanded ? "panel" : "pill");
}

export function approvalStatus(scope: StatusScope, requestId?: string): Locator {
  return statusSurface(scope).locator(requestId
    ? `.status-item[data-agent-request-state="approval"][data-agent-request-id="${requestId}"]`
    : '.status-item[data-agent-request-state="approval"]');
}

export function approvalDecision(item: Locator, decision: ApprovalDecision): Locator {
  return item.locator(`[data-agent-request-decision="${decision}"][aria-disabled="false"]`);
}

export function routeNotices(scope: StatusScope): Locator {
  return scope.locator(".composer .provider-readiness, [data-route-check]");
}

export async function setMoreDecisionsOpen(item: Locator, open: boolean): Promise<void> {
  const toggle = item.getByRole("button", { name: "More decisions" });
  if ((await toggle.getAttribute("aria-expanded")) !== String(open)) await toggle.click();
  await expect(item.getByRole("menu", { name: "More decisions" })).toHaveCount(open ? 1 : 0);
}

export async function decideApproval(item: Locator, decision: ApprovalDecision): Promise<void> {
  await setStatusExpanded(item, true);
  if (decision === "cancel") await setMoreDecisionsOpen(item, true);
  await approvalDecision(item, decision).click();
}
