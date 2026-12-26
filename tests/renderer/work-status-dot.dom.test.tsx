import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkRowTime, WorkStatusDot } from "../../src/renderer/src/components/sidebar/WorkStatusDot";

const updatedAt = new Date(2026, 7, 11, 11, 57).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 7, 11, 12));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Work status dots", () => {
  it("draws one dot for each signal, the working mark while a chat runs, and nothing for a quiet chat", () => {
    for (const kind of ["approval", "input", "failed", "limited", "waiting", "unread"] as const) {
      const view = render(<WorkStatusDot conversationId={`dot-${kind}`} kind={kind} />);
      expect(view.container.querySelectorAll(`[data-work-status="${kind}"] > .work-status-dot`)).toHaveLength(1);
      expect(view.container.querySelector("svg")).toBeNull();
      expect(view.container).toHaveTextContent(/^$/u);
      view.unmount();
    }
    const working = render(<WorkStatusDot conversationId="dot-working" kind="working" />);
    expect(working.container.querySelector('[data-work-status="working"] .agent-pixel-loader[data-rhythm="orbit"]')).not.toBeNull();
    expect(working.container.querySelector(".work-status-dot")).toBeNull();
    working.unmount();
    const quiet = render(<WorkStatusDot conversationId="dot-quiet" kind={null} />);
    expect(quiet.container).toBeEmptyDOMElement();
  });

  it("evicts old thread dots without replaying arrivals and retains recent observations", () => {
    const old = render(<WorkStatusDot conversationId="cache-old" kind="working" />);
    old.unmount();
    const recent = render(<>{Array.from({ length: 1_024 }, (_, index) => (
      <WorkStatusDot key={index} conversationId={`cache-recent-${index}`} kind={null} />
    ))}</>);
    recent.unmount();

    const retained = render(<WorkStatusDot conversationId="cache-recent-1023" kind="unread" />);
    expect(retained.container.querySelector('[data-work-status="unread"]'))
      .toHaveAttribute("data-work-arrival");
    retained.unmount();

    const evicted = render(<WorkStatusDot conversationId="cache-old" kind="unread" />);
    expect(evicted.container.querySelector('[data-work-status="unread"]'))
      .not.toHaveAttribute("data-work-arrival");
    evicted.unmount();
  });

  it("does not pop on initial render or remount, and pops once when the signal changes", () => {
    const dot = (kind: "approval" | "input") => <WorkStatusDot conversationId="consecutive-arrival" kind={kind} />;
    const view = render(dot("approval"));
    expect(view.container.querySelector("[data-work-arrival]")).toBeNull();
    view.rerender(dot("input"));
    expect(view.container.querySelector('[data-work-status="input"]')).toHaveAttribute("data-work-arrival");
    view.rerender(dot("input"));
    expect(view.container.querySelectorAll("[data-work-arrival]")).toHaveLength(1);
    view.unmount();

    const remounted = render(dot("input"));
    expect(remounted.container.querySelector("[data-work-arrival]")).toBeNull();
    remounted.unmount();
  });
});

describe("Work row time", () => {
  it("refreshes elapsed time only while visible and removes its timer on unmount", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const view = render(<WorkRowTime updatedAt={updatedAt} workingSince={updatedAt} />);
    expect(view.container.querySelector("time")).toHaveAttribute("datetime", updatedAt);
    expect(view.container).toHaveTextContent(/^3m$/u);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(view.container).toHaveTextContent(/^4m$/u);

    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(view.container).toHaveTextContent(/^4m$/u);

    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(view.container).toHaveTextContent(/^9m$/u);
    expect(view.container.querySelector("[aria-live]")).toBeNull();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ages resting rows every minute with one shared timer while visible", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const view = render(<>{["idle-a", "idle-b", "idle-c"].map((id) => (
      <WorkRowTime key={id} updatedAt={updatedAt} workingSince={null} />
    ))}</>);
    expect([...view.container.querySelectorAll("time")].map((time) => time.textContent)).toEqual(["3m", "3m", "3m"]);
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect([...view.container.querySelectorAll("time")].map((time) => time.textContent)).toEqual(["4m", "4m", "4m"]);

    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect([...view.container.querySelectorAll("time")].map((time) => time.textContent)).toEqual(["9m", "9m", "9m"]);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
