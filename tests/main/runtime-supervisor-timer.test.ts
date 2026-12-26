import { describe, expect, it, vi } from "vitest";
import { SupervisorTimer } from "../../src/main/runtime-supervisor-values";

function fakeClock() {
  let nextHandle = 0;
  const pending = new Map<number, () => void>();
  const setTimer = ((expired: () => void) => {
    const handle = nextHandle;
    nextHandle += 1;
    pending.set(handle, expired);
    return handle;
  }) as unknown as typeof setTimeout;
  const clearTimer = ((handle: number) => { pending.delete(handle); }) as unknown as typeof clearTimeout;
  const fire = (): void => {
    const due = [...pending.values()];
    pending.clear();
    for (const expired of due) expired();
  };
  return { setTimer, clearTimer, fire, pendingCount: () => pending.size };
}

describe("SupervisorTimer", () => {
  it("reports itself scheduled until it expires", () => {
    const clock = fakeClock();
    const timer = new SupervisorTimer(clock.setTimer, clock.clearTimer);
    const expired = vi.fn(() => { expect(timer.scheduled).toBe(false); });
    expect(timer.scheduled).toBe(false);
    timer.schedule(expired, 10);
    expect(timer.scheduled).toBe(true);
    clock.fire();
    expect(expired).toHaveBeenCalledTimes(1);
    expect(timer.scheduled).toBe(false);
  });

  it("replaces a pending expiry instead of running both", () => {
    const clock = fakeClock();
    const timer = new SupervisorTimer(clock.setTimer, clock.clearTimer);
    const first = vi.fn();
    const second = vi.fn();
    timer.schedule(first, 10);
    timer.schedule(second, 10);
    expect(clock.pendingCount()).toBe(1);
    clock.fire();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending expiry, including one whose handle is zero", () => {
    const clock = fakeClock();
    const timer = new SupervisorTimer(clock.setTimer, clock.clearTimer);
    const expired = vi.fn();
    timer.schedule(expired, 10);
    timer.clear();
    expect(timer.scheduled).toBe(false);
    expect(clock.pendingCount()).toBe(0);
    clock.fire();
    expect(expired).not.toHaveBeenCalled();
    timer.clear();
    expect(timer.scheduled).toBe(false);
  });

  it("can be scheduled again from its own expiry", () => {
    const clock = fakeClock();
    const timer = new SupervisorTimer(clock.setTimer, clock.clearTimer);
    const again = vi.fn();
    timer.schedule(() => timer.schedule(again, 10), 10);
    clock.fire();
    expect(timer.scheduled).toBe(true);
    clock.fire();
    expect(again).toHaveBeenCalledTimes(1);
    expect(timer.scheduled).toBe(false);
  });
});
