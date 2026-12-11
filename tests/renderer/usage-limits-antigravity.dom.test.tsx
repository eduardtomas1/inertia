import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsageLimitsPanel } from "../../src/renderer/src/components/UsageLimitsPanel";
import type { ServerEvent } from "../../src/shared/contracts";
import type { UsageAccount } from "../../src/shared/provider-usage-limits";
import { usageAccount } from "../helpers/usage-limits";

afterEach(() => { vi.restoreAllMocks(); });

/** Windows shaped as the `agy usage --json` reader reports them, with invented values. */
function antigravityAccount(groupName = "Alpha Models"): UsageAccount {
  const later = new Date(Date.now() + 2 * 86_400_000 + 30_000).toISOString();
  return usageAccount({
    id: "native:antigravity", providerId: "antigravity", providerLabel: "Antigravity", label: "Antigravity account",
    email: null, plan: null, identityKey: null, credits: null, canReset: false,
    windows: [
      { id: "antigravity:alpha-models:alpha-weekly", label: `${groupName} · Weekly`, remainingPercent: 37, windowMinutes: 10_080, resetsAt: later },
      { id: "antigravity:alpha-models:alpha-5h", label: `${groupName} · Session · not in effect`, remainingPercent: null, windowMinutes: 300, resetsAt: null },
      { id: "antigravity:partner-models:partner-weekly", label: "Partner models · Weekly", remainingPercent: 82, windowMinutes: 10_080, resetsAt: null },
      { id: "antigravity:partner-models:partner-5h", label: "Partner models · Session", remainingPercent: 55, windowMinutes: 300, resetsAt: null },
    ],
  });
}

function respond(account: UsageAccount) {
  return vi.fn(async (): Promise<ServerEvent> => ({ type: "request.result", requestId: crypto.randomUUID(),
    result: { kind: "usage.limits", snapshot: { accounts: [account], sources: [], checkedAt: new Date().toISOString() } } }));
}

const figures = (region: HTMLElement): string[] => [...region.querySelectorAll(".limit-card")].map((card) => (
  `${card.querySelector(".limit-card-label")?.textContent} ${card.querySelector(".limit-card-figure")?.textContent}`
));

describe("Antigravity limits", () => {
  it("shows group-qualified windows and never shows a disabled bucket as remaining quota", async () => {
    render(<UsageLimitsPanel status="online" request={respond(antigravityAccount())} />);
    const region = await screen.findByRole("region", { name: "Antigravity limits" });
    expect(figures(region)).toEqual([
      "Alpha Models · Session · not in effect Not reported",
      "Partner models · Session 55%left",
      "Alpha Models · Weekly 37%left",
      "Partner models · Weekly 82%left",
    ]);
    expect(region).not.toHaveTextContent("100%");
    expect(within(region).getByRole("button", { name: "Antigravity account: quota not reported" })).toBeVisible();
    expect(within(region).getByRole("button", { name: /^Antigravity account: 37% left, resets in 2d 0h/u })).toBeVisible();

    const disabled = region.querySelectorAll<HTMLElement>(".limit-card")[0]!;
    expect(disabled.querySelector(".limit-bar-fill")).toBeNull();
    await userEvent.click(within(disabled).getByRole("button", { name: "Antigravity account details" }));
    const details = within(region).getByRole("group", { name: "Antigravity account details" });
    expect(within(details).getByText("Account").closest("div")).toHaveTextContent("AccountNot reported");
    expect(within(details).getByText("Identity unverified; this account stays separate to avoid double counting.")).toBeVisible();
    const disabledRow = within(details).getByText("Alpha Models · Session · not in effect").closest("li")!;
    expect(disabledRow).toHaveTextContent("Unavailable remaining");
    expect(disabledRow).toHaveTextContent("Reset time unavailable");
    expect(within(details).queryByRole("button", { name: "Use reset" })).not.toBeInTheDocument();
  });

  it("renders provider-reported group names as text", async () => {
    const name = "<img src=x onerror=alert(1)>";
    const { container } = render(<UsageLimitsPanel status="online" request={respond(antigravityAccount(name))} />);
    const region = await screen.findByRole("region", { name: "Antigravity limits" });
    expect(within(region).getByText(`${name} · Weekly`)).toBeVisible();
    expect(container.querySelector("img[src='x']")).toBeNull();
  });
});
