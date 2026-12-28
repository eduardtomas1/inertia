import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LimitResetCommandRunner } from "../../src/renderer/src/components/composer/limitResetClient";
import { LimitResetStatus } from "../../src/renderer/src/components/status-surface/LimitResetStatus";
import type { LimitResetResult } from "../../src/shared/limit-reset";
import { parseCssRules } from "./css-rules";
import {
  StatusHarness,
  queryStatusItem,
  statusAnnouncement,
  statusItem,
  statusPanel,
  statusPanelBody,
  statusPanelFooter,
} from "./support/status-surface";

const conversationId = "11111111-1111-4111-8111-111111111111";
const failedTurnId = "22222222-2222-4222-8222-222222222222";
const id = "33333333-3333-4333-8333-333333333333";
const resetsAt = "2026-10-02T03:16:55.000Z";
const result = (): LimitResetResult => ({ kind: "conversation.limit-reset", conversationId,
  offer: { failedTurnId, resetsAt, canResume: true, unavailableReason: null }, plan: null, usageLimited: false });
const pending = (): LimitResetResult => ({ ...result(), plan: { id, conversationId, failedTurnId, resetsAt, state: "waiting", error: null } });
function status(
  run: LimitResetCommandRunner,
  owner = conversationId,
  providerState = "ready",
  update: Partial<React.ComponentProps<typeof LimitResetStatus>> = {},
) {
  return (
    <StatusHarness>
      <LimitResetStatus conversationId={owner} latestTurnId={failedTurnId} snoozedUntil={null} disabled={false}
        providerState={providerState} onCommand={run} {...update} />
    </StatusHarness>
  );
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("usage limit status", () => {
  it("schedules only after an explicit click and cancels the returned plan identity", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(result()).mockResolvedValueOnce(pending()).mockResolvedValueOnce(result());
    render(status(run));
    const resume = await screen.findByRole("button", { name: "Resume at reset" });
    expect(run.mock.calls.map(([command]) => command.type)).toEqual(["conversation.limit-reset.get"]);
    expect(statusItem()).toHaveAttribute("data-status-kind", "limit");
    expect(statusItem()).toHaveAttribute("data-status-tone", "attention");
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    expect(statusItem()).toHaveAttribute("data-limit-reset-state", "offer");
    expect(statusItem()).toHaveAccessibleName("Usage limit reached");
    expect(statusAnnouncement()).toMatch(/^Usage limit reached\. Resets /u);
    expect(resume).toHaveAttribute("data-emphasis", "primary");
    expect(screen.getByRole("button", { name: "Snooze until reset" })).toHaveAttribute("data-emphasis", "quiet");
    fireEvent.click(screen.getByRole("button", { name: "Resume at reset" }));
    await screen.findByText("Resume scheduled");
    expect(statusItem()).toHaveAttribute("data-limit-reset-state", "scheduled");
    await waitFor(() => expect(statusAnnouncement()).toMatch(/^Resume scheduled\. Resumes /u));
    expect(run.mock.calls[1]![0]).toMatchObject({ type: "conversation.limit-reset.schedule", payload: { conversationId, failedTurnId, resetsAt, id: expect.any(String) } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel resume" }));
    await screen.findByRole("button", { name: "Resume at reset" });
    expect(run.mock.calls[2]![0]).toEqual({ type: "conversation.limit-reset.cancel", payload: { conversationId, id } });
  });
  it("keeps snoozing distinct from scheduling and supports keyboard focus", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result());
    render(status(run));
    const snooze = await screen.findByRole("button", { name: "Snooze until reset" });
    snooze.focus(); expect(snooze).toHaveFocus(); fireEvent.click(snooze);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1]![0]).toEqual({ type: "conversation.limit-reset.snooze", payload: { conversationId, failedTurnId, resetsAt } });
  });
  it("shows nothing and invents no controls for unavailable quota", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: null });
    render(status(run));
    await act(async () => undefined);
    expect(queryStatusItem()).toBeNull();
  });
  it("says a usage limit was reached, without a time or actions, while no reset is reported", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: null, usageLimited: true });
    render(status(run));
    await screen.findByText("Usage limit reached", { selector: ".status-title" });
    const row = statusItem();
    expect(row).toHaveTextContent(/^Usage limit reached$/);
    expect(row).toHaveAttribute("data-limit-reset-state", "limited");
    expect(row).toHaveAttribute("data-status-form", "pill");
    expect(row.querySelector("time")).toBeNull();
    expect(within(row).queryAllByRole("button")).toEqual([]);
  });
  it("offers another model beside the plain limit, and behind the pill once a reset is known", async () => {
    const onContinueElsewhere = vi.fn();
    const limited = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: null, usageLimited: true });
    const first = render(status(limited, conversationId, "ready", { onContinueElsewhere }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue with another model" }));
    expect(onContinueElsewhere).toHaveBeenCalledOnce();
    first.unmount();

    render(status(vi.fn<LimitResetCommandRunner>().mockResolvedValue(result()), conversationId, "ready", { onContinueElsewhere }));
    await screen.findByRole("button", { name: "Resume at reset" });
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    fireEvent.click(statusItem().querySelector<HTMLElement>(".status-toggle")!);
    fireEvent.click(within(statusPanel()).getByRole("button", { name: "Continue with another model" }));
    expect(onContinueElsewhere).toHaveBeenCalledTimes(2);
  });
  it("keeps the limit on the neutral surface, with the state colour on its icon only and a reset time that truncates", () => {
    const css = readFileSync(join(process.cwd(), "src/renderer/src/components/status-surface/StatusSurface.css"), "utf8");
    const rules = parseCssRules(css).filter(({ context }) => context === "");
    const rule = (selector: string) => rules.find(({ selectors }) => selectors.includes(selector))?.declarations;
    expect(rule(".status-surface-body")?.get("background")).toBe("var(--surface-raised)");
    expect(rule('.status-item[data-status-tone="attention"] .status-icon')?.get("color")).toBe("var(--warning)");
    expect(rule('.status-item[data-status-tone="danger"] .status-icon')?.get("color")).toBe("var(--danger)");
    const toned = rules.filter(({ selectors }) => selectors.some((selector) => selector.includes("data-status-tone")));
    expect(toned.map(({ selectors }) => selectors.join(", "))).toEqual([
      '.status-item[data-status-tone="approval"] .status-icon',
      '.status-item[data-status-tone="input"] .status-icon',
      '.status-item[data-status-tone="attention"] .status-icon',
      '.status-item[data-status-tone="danger"] .status-icon',
    ]);
    const detail = rule(".status-detail")!;
    expect([detail.get("min-width"), detail.get("overflow"), detail.get("text-overflow"), detail.get("white-space")])
      .toEqual(["0", "hidden", "ellipsis", "nowrap"]);
  });
  it("drops a late response from a different chat", async () => {
    let resolve!: (value: LimitResetResult) => void;
    const promise = new Promise<LimitResetResult>((done) => { resolve = done; });
    const other = "44444444-4444-4444-8444-444444444444";
    const run = vi.fn<LimitResetCommandRunner>().mockReturnValueOnce(promise).mockResolvedValue({ ...result(), conversationId: other, offer: null });
    const view = render(status(run));
    view.rerender(status(run, other));
    await act(async () => { resolve(pending()); await promise; });
    expect(queryStatusItem()).toBeNull();
  });
  it("does not let an older poll restore a cancelled plan", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) + 60_000);
    let resolvePoll!: (value: LimitResetResult) => void;
    const poll = new Promise<LimitResetResult>((resolve) => { resolvePoll = resolve; });
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(pending()).mockReturnValueOnce(poll).mockResolvedValueOnce(result());
    const view = render(status(run));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    fireEvent.click(screen.getByRole("button", { name: "Cancel resume" }));
    await act(async () => undefined);
    expect(screen.getByRole("button", { name: "Resume at reset" })).toBeVisible();
    await act(async () => { resolvePoll(pending()); await poll; });
    expect(screen.queryByText("Resume scheduled")).not.toBeInTheDocument();
    view.unmount();
  });
  it("offers Resume now for a missed plan without sending automatically", async () => {
    const missed = pending(); missed.plan!.state = "missed"; missed.offer = null;
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(missed).mockResolvedValueOnce({ ...pending(), offer: null });
    render(status(run));
    await screen.findByText("Resume missed");
    expect(statusItem()).toHaveAttribute("data-status-tone", "danger");
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(within(statusPanel()).getByRole("status")).toHaveTextContent("nothing was sent");
    expect(screen.getByRole("button", { name: "Resume now" })).toHaveAttribute("data-emphasis", "primary");
    expect(screen.getByRole("button", { name: "Cancel resume" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Resume now" }));
    await screen.findByText("Resume scheduled");
    expect(run.mock.calls[1]![0]).toEqual({ type: "conversation.limit-reset.resume", payload: { conversationId, id } });
  });
  it("explains a missed resume with the scheduler's reason when it gives one", async () => {
    const missed = pending(); missed.offer = null;
    missed.plan = { ...missed.plan!, state: "missed", error: "The provider did not report new quota within an hour of the reset, so nothing was sent." };
    render(status(vi.fn<LimitResetCommandRunner>().mockResolvedValue(missed)));
    await screen.findByText("Resume missed");
    expect(within(statusPanel()).getByRole("status")).toHaveTextContent("did not report new quota within an hour of the reset");
    expect(screen.getByRole("button", { name: "Resume now" })).toBeVisible();
  });
  it("does not let an older turn's plan hide the offer for the latest failed turn", async () => {
    const newer = "55555555-5555-4555-8555-555555555555";
    const stale = pending(); stale.plan!.state = "blocked"; stale.plan!.error = "The chat changed.";
    stale.offer = { ...stale.offer!, failedTurnId: newer };
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(stale);
    render(status(run, conversationId, "ready", { latestTurnId: newer }));
    expect(await screen.findByRole("button", { name: "Resume at reset" })).toBeVisible();
    expect(screen.queryByText("Resume needs attention")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel resume" })).not.toBeInTheDocument();
  });
  it("explains a blocked automatic resume while retaining cancellation", async () => {
    const value = pending(); value.plan!.state = "blocked"; value.plan!.error = "The account changed. Resume manually.";
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(value);
    render(status(run));
    await screen.findByText("Resume needs attention");
    expect(within(statusPanel()).getByRole("status")).toHaveTextContent("The account changed.");
    expect(screen.getByRole("button", { name: "Cancel resume" })).toBeEnabled();
  });
});

describe("quota reset account reads", () => {
  const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
  it("reads a failed chat without a reported limit once instead of polling", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 3_600_000);
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: null });
    const view = render(status(run)); await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    await act(async () => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
    view.rerender(status(run, conversationId, "checking")); await flush();
    expect(run).toHaveBeenCalledOnce();
  });
  it("retries a rejected first read until the row has its data", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 3_600_000);
    const run = vi.fn<LimitResetCommandRunner>().mockRejectedValueOnce(new Error("The runtime restarted.")).mockResolvedValue(result());
    render(status(run)); await flush();
    expect(queryStatusItem()).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByRole("button", { name: "Resume at reset" })).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("asks again with a bounded backoff while a usage-limited chat has no offer yet", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 3_600_000);
    const empty = { ...result(), offer: null, usageLimited: true };
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(empty).mockResolvedValueOnce(empty).mockResolvedValue({ ...result(), usageLimited: true });
    render(status(run)); await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(run).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(run).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(screen.getByRole("button", { name: "Resume at reset" })).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(run).toHaveBeenCalledTimes(3);
  });
  it("stops the backoff, then asks once more when the window returns or the provider changes", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 3_600_000);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: null, usageLimited: true });
    const view = render(status(run)); await flush();
    for (let step = 0; step < 8; step += 1) await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(run).toHaveBeenCalledTimes(5);
    focus.mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event("blur")); await vi.advanceTimersByTimeAsync(0); });
    focus.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
    for (let step = 0; step < 4; step += 1) await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(run).toHaveBeenCalledTimes(6);
    view.rerender(status(run, conversationId, "checking")); await flush();
    for (let step = 0; step < 4; step += 1) await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(run).toHaveBeenCalledTimes(7);
  });
  it("asks nothing more after unmount or a chat switch", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 3_600_000);
    const other = "44444444-4444-4444-8444-444444444444";
    const run = vi.fn<LimitResetCommandRunner>(async (command) => command.payload.conversationId === other
      ? { ...result(), conversationId: other, offer: null }
      : { ...result(), offer: null, usageLimited: true });
    const view = render(status(run)); await flush();
    view.rerender(status(run, other)); await flush();
    for (let step = 0; step < 4; step += 1) await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(run.mock.calls.map(([command]) => command.payload.conversationId)).toEqual([conversationId, other]);
    const second = render(status(run)); await flush();
    second.unmount();
    for (let step = 0; step < 4; step += 1) await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(run).toHaveBeenCalledTimes(3);
    view.unmount();
  });
  it("refreshes a reported limit once at its reset instead of polling", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 10 * 60_000);
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result());
    render(status(run)); await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(9 * 60_000); });
    expect(run).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("waits for a focused, visible window before the first account read", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 3_600_000);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result());
    render(status(run)); await flush();
    expect(run).not.toHaveBeenCalled();
    focus.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
    expect(run).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Resume at reset" })).toBeVisible();
  });
  it("defers the reset-time read while the window is hidden or unfocused", async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.parse(resetsAt) - 5_000);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result());
    render(status(run)); await flush();
    expect(run).toHaveBeenCalledOnce();
    focus.mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event("blur")); await vi.advanceTimersByTimeAsync(60_000); });
    expect(run).toHaveBeenCalledOnce();
    focus.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(30_000); });
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("shows why automatic resume is unavailable as text tied to the action", async () => {
    const reason = "This login does not name a stable account, so Inertia cannot confirm it at the reset.";
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: { failedTurnId, resetsAt, canResume: false, unavailableReason: reason } });
    render(status(run));
    const resume = await screen.findByRole("button", { name: "Resume at reset" });
    expect(resume).toHaveAttribute("aria-disabled", "true");
    expect(resume).toHaveAccessibleDescription(reason);
    expect(screen.getByText(reason)).toBeVisible();
    expect(resume).not.toHaveAttribute("title");
  });
  it("opens again to show a rejected action after the person folded it, and announces the reason", async () => {
    const reason = "The reported limit changed. Check the new reset time and try again.";
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result()).mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error(reason));
    render(status(run, conversationId, "ready", { onContinueElsewhere: () => undefined }));
    await screen.findByRole("button", { name: "Resume at reset" });
    const toggle = statusItem().querySelector<HTMLElement>(".status-toggle")!;
    fireEvent.click(toggle);
    expect(within(statusPanelFooter()).getByRole("button", { name: "Continue with another model" })).toBeVisible();
    fireEvent.click(toggle);
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");

    fireEvent.click(screen.getByRole("button", { name: "Resume at reset" }));
    await waitFor(() => expect(statusItem()).toHaveAttribute("data-status-form", "panel"));
    expect(within(statusPanelBody()).getByRole("alert")).toHaveTextContent(reason);
    await waitFor(() => expect(statusAnnouncement()).toMatch(new RegExp(`^Usage limit reached\\. Resets .+\\. ${reason.replaceAll(".", "\\.")}$`, "u")));
  });
  it("shows the current limit after a rejected action", async () => {
    const moved = new Date(Date.parse(resetsAt) + 3_600_000).toISOString();
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(result())
      .mockRejectedValueOnce(new Error("The reported limit changed. Check the new reset time and try again."))
      .mockResolvedValueOnce({ ...result(), offer: { failedTurnId, resetsAt: moved, canResume: true, unavailableReason: null } });
    render(status(run));
    fireEvent.click(await screen.findByRole("button", { name: "Resume at reset" }));
    await waitFor(() => expect(within(statusPanel()).getByRole("alert")).toBeVisible());
    await waitFor(() => expect(statusItem().querySelector("time")).toHaveAttribute("dateTime", moved));
  });
});

describe("quota reset row lifetime", () => {
  it("produces no React warning when a read resolves after unmount", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let resolve!: (value: LimitResetResult) => void;
    const run = vi.fn<LimitResetCommandRunner>(() => new Promise((done) => { resolve = done; }));
    const view = render(status(run));
    view.unmount();
    await act(async () => { resolve({ ...result(), offer: null }); });
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("usage limit focus", () => {
  it("keeps focus on the action while busy and on its replacement after scheduling", async () => {
    let resolve!: (value: LimitResetResult) => void;
    const scheduled = new Promise<LimitResetResult>((done) => { resolve = done; });
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(result()).mockReturnValueOnce(scheduled);
    render(status(run));
    const resume = await screen.findByRole("button", { name: "Resume at reset" });
    resume.focus();
    fireEvent.click(resume);
    expect(resume).toHaveAttribute("aria-disabled", "true");
    expect(resume).not.toBeDisabled();
    expect(resume).toHaveFocus();
    fireEvent.click(resume);
    expect(run).toHaveBeenCalledTimes(2);
    await act(async () => { resolve(pending()); await scheduled; });
    const cancel = screen.getByRole("button", { name: "Cancel resume" });
    expect(cancel).toHaveFocus();
    expect(cancel).not.toHaveAttribute("aria-disabled");
  });
  it("keeps focus in the row when Resume now replaces the missed actions", async () => {
    const missed = pending(); missed.plan!.state = "missed"; missed.offer = null;
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(missed).mockResolvedValueOnce({ ...pending(), offer: null });
    render(status(run));
    const resumeNow = await screen.findByRole("button", { name: "Resume now" });
    resumeNow.focus();
    fireEvent.click(resumeNow);
    await screen.findByText("Resume scheduled");
    expect(screen.getByRole("button", { name: "Cancel resume" })).toHaveFocus();
  });
  it("leaves focus where the user moved it while Resume now was pending", async () => {
    const missed = pending(); missed.plan!.state = "missed"; missed.offer = null;
    let resolve!: (value: LimitResetResult) => void;
    const resumed = new Promise<LimitResetResult>((done) => { resolve = done; });
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValueOnce(missed).mockReturnValueOnce(resumed);
    render(<>{status(run)}<textarea aria-label="Message" /></>);
    const resumeNow = await screen.findByRole("button", { name: "Resume now" });
    resumeNow.focus();
    fireEvent.click(resumeNow);
    const message = screen.getByRole("textbox", { name: "Message" });
    message.focus();
    await act(async () => { resolve({ ...pending(), offer: null }); await resumed; });
    expect(screen.getByText("Resume scheduled")).toBeVisible();
    expect(message).toHaveFocus();
  });
  it("marks unavailable actions without removing them from the focus order", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue({ ...result(), offer: { failedTurnId, resetsAt, canResume: false, unavailableReason: "Secure storage is unavailable, so Inertia cannot confirm the account at the reset." } });
    render(status(run, conversationId, "ready", { snoozedUntil: resetsAt }));
    const resume = await screen.findByRole("button", { name: "Resume at reset" });
    const snoozed = screen.getByRole("button", { name: "Snoozed until reset" });
    expect(resume).toHaveAttribute("aria-disabled", "true");
    expect(snoozed).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(resume);
    fireEvent.click(snoozed);
    expect(run).toHaveBeenCalledTimes(1);
    expect(statusItem()).toHaveAttribute("data-limit-reset-state", "offer");
  });
  it("offers a later reset again after a snooze until an earlier one", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result());
    render(status(run, conversationId, "ready", { snoozedUntil: "2026-10-02T01:16:55.000Z" }));
    const resume = await screen.findByRole("button", { name: "Resume at reset" });
    expect(resume).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Snooze until reset" })).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: "Snoozed until reset" })).toBeNull();
  });
  it("reports a failed action as an alert without the diagnostic reference", async () => {
    const run = vi.fn<LimitResetCommandRunner>().mockResolvedValue(result()).mockResolvedValueOnce(result())
      .mockRejectedValueOnce(new Error("The reported limit changed. Check the new reset time and try again. [incident:21feb702-c9bc-4896-a470-8cb97fd58d25]"));
    render(status(run));
    fireEvent.click(await screen.findByRole("button", { name: "Resume at reset" }));
    await waitFor(() => expect(within(statusPanel()).getByRole("alert")).toBeVisible());
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent(/^The reported limit changed\. Check the new reset time and try again\.$/u);
    expect(within(statusPanel()).queryByRole("status")).not.toBeInTheDocument();
  });
});
