import { describe, expect, it } from "vitest";

import type { AgentActivity, RuntimeMutationEvent } from "../../src/shared/contracts";
import { DEFAULT_WATCHER_SHARING, WATCHER_BUDGET_LIMITS } from "../../src/shared/watcher-policy";
import type { WatcherWakeTrigger } from "../../src/shared/watcher";
import {
  WATCHER_ACCUMULATE_AGE_COOLDOWNS,
  WATCHER_ACCUMULATE_MIN,
  WATCHER_QUIET_AFTER_MS,
  WATCHER_RECHECK_MS,
  WATCHER_RETRY_BASE_MS,
  WATCHER_SETTLE_DELAY_MS,
  WATCHER_SPACING_MAX_COOLDOWNS,
  WATCHER_STALL_TICK_MS,
  WatcherWakeScheduler,
  type WatcherWakeAttempt,
  type WatcherWakeContext,
} from "../../src/server/runtime/watcher/watcher-wake-scheduler";
import { FakeTurnScheduler } from "../support/fake-turn-provider";

const LINK = "link-1";
const WATCHED = "watched-1";
const COOLDOWN_MS = 45_000;
const ALLOWANCE = WATCHER_BUDGET_LIMITS.wakesPerWatchedTurn.default;

class ClockedScheduler extends FakeTurnScheduler {
  now = 1_000_000;
  readonly dueAt = new Map<number, number>();

  override setTimeout(callback: () => void, delayMs: number): number {
    const id = super.setTimeout(callback, delayMs);
    this.dueAt.set(id, this.now + delayMs);
    return id;
  }

  override clearTimeout(handle: unknown): void {
    super.clearTimeout(handle);
    this.dueAt.delete(handle as number);
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const next = [...this.dueAt].filter(([, due]) => due <= target).sort(([, left], [, right]) => left - right)[0];
      if (!next) break;
      const [id, due] = next;
      this.now = Math.max(this.now, due);
      const callback = this.callbacks.get(id)!;
      this.callbacks.delete(id);
      this.delays.delete(id);
      this.dueAt.delete(id);
      callback();
    }
    this.now = target;
  }
}

interface Wake {
  linkId: string;
  trigger: WatcherWakeTrigger;
  context: WatcherWakeContext;
  at: number;
}

function harness(options: {
  attempt?: () => WatcherWakeAttempt | Promise<WatcherWakeAttempt>;
  allowance?: () => number;
} = {}) {
  const timers = new ClockedScheduler();
  const wakes: Wake[] = [];
  const quiet: number[] = [];
  const exhausted: number[] = [];
  const errors: unknown[] = [];
  const state = { busy: false };
  const scheduler = new WatcherWakeScheduler({
    scheduler: timers,
    clock: () => timers.now,
    onWake: (linkId, trigger, context) => {
      wakes.push({ linkId, trigger, context, at: timers.now });
      return options.attempt?.() ?? "started";
    },
    onQuiet: () => quiet.push(timers.now),
    isBusy: () => state.busy,
    allowance: options.allowance ?? (() => ALLOWANCE),
    onBudgetExhausted: () => exhausted.push(timers.now),
    cooldownMs: () => COOLDOWN_MS,
    onError: (_linkId, error) => errors.push(error),
  });
  return { timers, scheduler, wakes, quiet, exhausted, errors, state, start: timers.now };
}

let sequence = 0;
function settled(kind: AgentActivity["kind"] = "file", status: AgentActivity["status"] = "completed"): RuntimeMutationEvent {
  sequence += 1;
  return {
    type: "agent.activity",
    activity: {
      id: `activity-${sequence}`, conversationId: WATCHED, runId: "run", turnId: "turn-1", kind,
      title: "Read", detail: null, status, createdAt: new Date().toISOString(),
    },
  };
}
const started = (turnId = "turn-1"): RuntimeMutationEvent => ({ type: "agent.started", conversationId: WATCHED, runId: "run", turnId });
const text: RuntimeMutationEvent = { type: "agent.text", conversationId: WATCHED, runId: "run", turnId: "turn-1", text: "hello" };
const reasoning: RuntimeMutationEvent = { type: "agent.reasoning", conversationId: WATCHED, runId: "run", turnId: "turn-1", text: "hmm" };
const plan: RuntimeMutationEvent = {
  type: "agent.plan.updated",
  plan: { conversationId: WATCHED, runId: "run", turnId: "turn-1", explanation: null, steps: [] },
};

describe("watcher wake scheduler", () => {
  it("uses the current live setting for a completed command already waiting for a batch", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.track(LINK, { watchedTurnId: "turn-1", watchedRunning: true });
    scheduler.observe(LINK, settled("command"));
    timers.advance(5_000);
    expect(wakes).toEqual([]);
    scheduler.track(LINK, { live: DEFAULT_WATCHER_SHARING });
    timers.advance(0);
    expect(wakes).toHaveLength(1);
    scheduler.wakeFinished(LINK);
    scheduler.track(LINK, { live: null });
    scheduler.observe(LINK, settled("tool"));
    scheduler.track(LINK, { live: DEFAULT_WATCHER_SHARING });
    timers.advance(COOLDOWN_MS - 1);
    expect(wakes).toHaveLength(1);
    timers.advance(1);
    expect(wakes).toHaveLength(2);
  });

  it("does not count a delivery setting change as main chat activity", () => {
    const { scheduler, timers, quiet } = harness();
    scheduler.track(LINK, { watchedTurnId: "turn-1", watchedRunning: true });
    timers.advance(WATCHER_QUIET_AFTER_MS - WATCHER_STALL_TICK_MS);
    scheduler.track(LINK, { live: DEFAULT_WATCHER_SHARING });
    timers.advance(WATCHER_STALL_TICK_MS);
    expect(quiet).toHaveLength(1);
  });

  it("finishes a paged review at the final cursor when the turn ends during its first page", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.track(LINK, { watchedTurnId: "turn-1", watchedRunning: true });
    scheduler.requestWake(LINK, "initial");
    timers.advance(0);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.continueWake(LINK, null, "initial", "turn-1");
    scheduler.wakeFinished(LINK);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["initial", "turn-end"]);
  });

  it("coalesces shared replies in live mode, keeps the cooldown and checks the next turn independently", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.track(LINK, { live: DEFAULT_WATCHER_SHARING });
    scheduler.observe(LINK, started());
    scheduler.observe(LINK, reasoning);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toEqual([]);
    for (let i = 0; i < 1_000; i++) scheduler.observe(LINK, text);
    expect(scheduler.pendingEvents(LINK)).toBe(1);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(1);
    scheduler.wakeFinished(LINK);
    scheduler.observe(LINK, text);
    timers.advance(COOLDOWN_MS - 1);
    expect(wakes).toHaveLength(1);
    timers.advance(1);
    expect(wakes).toHaveLength(2);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.observe(LINK, started("turn-2"));
    scheduler.observe(LINK, text);
    expect(scheduler.pendingEvents(LINK)).toBe(0);
    scheduler.wakeFinished(LINK);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.at(-1)?.trigger).toBe("turn-end");
    scheduler.wakeFinished(LINK);
    scheduler.observe(LINK, { ...text, turnId: "turn-2" });
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.at(-1)?.context).toMatchObject({ watchedTurnId: "turn-2", final: false });
  });

  it("never wakes from hidden replies, empty replacements or private reasoning in live mode", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.track(LINK, { live: { ...DEFAULT_WATCHER_SHARING, partialReplies: false } });
    scheduler.observe(LINK, started());
    scheduler.observe(LINK, text);
    scheduler.track(LINK, { live: DEFAULT_WATCHER_SHARING });
    scheduler.observe(LINK, reasoning);
    scheduler.observe(LINK, { ...text, text: " ", replace: true });
    scheduler.observe(LINK, { type: "agent.text.replaced", turnId: "turn-1", runId: "run", conversationId: WATCHED, message: null });
    timers.advance(COOLDOWN_MS);
    expect(wakes).toEqual([]);
  });

  it("never wakes on text, reasoning or running activity", () => {
    const { scheduler, timers, wakes } = harness();
    expect(scheduler.observe(LINK, text)).toBe(false);
    expect(scheduler.observe(LINK, reasoning)).toBe(false);
    expect(scheduler.observe(LINK, settled("tool", "running"))).toBe(false);
    expect(scheduler.observe(LINK, settled("status"))).toBe(false);
    expect(scheduler.observe(LINK, settled("reasoning"))).toBe(false);
    timers.advance(30 * 60_000);
    expect(wakes).toEqual([]);
    expect(scheduler.pendingEvents(LINK)).toBe(0);
  });

  it("never wakes or counts a watched turn for a compaction of the watched chat", () => {
    const { scheduler, timers, wakes, quiet } = harness();
    const compactionEvents = [
      {
        type: "conversation.shell.updated",
        conversation: { id: WATCHED, archivedAt: null, compaction: { state: "compacting", trigger: "on-return", startedAt: "2026-10-25T09:00:00.000Z" } },
        runs: [],
      },
      {
        type: "agent.usage",
        usage: { conversationId: WATCHED, turnId: null, usedTokens: 12_000, promptCache: { lastRequestStartedAt: "2026-10-25T09:00:01.000Z", lifetimeMs: 300_000, source: "reported" } },
      },
      {
        type: "conversation.message.persisted",
        message: {
          id: "receipt", conversationId: WATCHED, turnId: null, role: "system", content: "/compact", attachments: [], createdAt: "2026-10-25T09:00:02.000Z",
          compaction: { providerId: "claude", beforeTokens: 240_000, afterTokens: 12_000, instructionForwarded: false, trigger: "on-return" },
        },
      },
      {
        type: "conversation.shell.updated",
        conversation: { id: WATCHED, archivedAt: null, compaction: { state: "idle", trigger: null, startedAt: null } },
        runs: [],
      },
    ] as unknown as RuntimeMutationEvent[];
    for (const event of compactionEvents) expect(scheduler.observe(LINK, event)).toBe(false);
    timers.advance(30 * 60_000);
    expect(wakes).toEqual([]);
    expect(quiet).toEqual([]);
    expect(scheduler.pendingEvents(LINK)).toBe(0);
  });

  it("waits for the settle delay and coalesces events into one wake", () => {
    const { scheduler, timers, wakes, start } = harness();
    expect(scheduler.observe(LINK, settled("tool"))).toBe(true);
    timers.advance(500);
    scheduler.observe(LINK, plan);
    timers.advance(500);
    scheduler.observe(LINK, settled("command"));
    expect(scheduler.pendingEvents(LINK)).toBe(3);
    timers.advance(WATCHER_SETTLE_DELAY_MS - 1_001);
    expect(wakes).toHaveLength(0);
    timers.advance(1);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ linkId: LINK, trigger: "activity", at: start + WATCHER_SETTLE_DELAY_MS });
    expect(wakes[0]!.context).toMatchObject({ final: false, events: 3 });
    expect(scheduler.pendingEvents(LINK)).toBe(0);
  });

  it("holds settled tool calls and commands until enough of them settle", () => {
    const { scheduler, timers, wakes } = harness();
    for (let index = 1; index < WATCHER_ACCUMULATE_MIN; index += 1) {
      expect(scheduler.observe(LINK, settled(index % 2 === 0 ? "tool" : "command"))).toBe(true);
      timers.advance(10_000);
    }
    expect(wakes).toHaveLength(0);
    expect(scheduler.pendingEvents(LINK)).toBe(WATCHER_ACCUMULATE_MIN - 1);
    scheduler.observe(LINK, settled("tool"));
    const observedAt = timers.now;
    timers.advance(0);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ trigger: "activity", at: observedAt, context: { events: WATCHER_ACCUMULATE_MIN } });
  });

  it("wakes for gathered tool calls once the first is older than the age limit", () => {
    const { scheduler, timers, wakes, start } = harness();
    scheduler.observe(LINK, settled("command"));
    timers.advance(60_000);
    scheduler.observe(LINK, settled("tool"));
    timers.advance(WATCHER_ACCUMULATE_AGE_COOLDOWNS * COOLDOWN_MS - 60_000 - 1);
    expect(wakes).toHaveLength(0);
    timers.advance(1);
    expect(wakes[0]).toMatchObject({ trigger: "activity", at: start + WATCHER_ACCUMULATE_AGE_COOLDOWNS * COOLDOWN_MS, context: { events: 2 } });
  });

  it("wakes at the cooldown for a file change, an error or a plan update among gathered tool calls", () => {
    const { scheduler, timers, wakes, start } = harness();
    scheduler.observe(LINK, settled("tool"));
    timers.advance(10_000);
    scheduler.observe(LINK, settled("file"));
    timers.advance(0);
    expect(wakes[0]).toMatchObject({ trigger: "activity", at: start + 10_000, context: { events: 2 } });
    for (const [index, immediate] of [settled("command", "failed"), settled("error"), plan].entries()) {
      scheduler.wakeFinished(LINK);
      const endedAt = timers.now;
      scheduler.observe(LINK, settled("command"));
      scheduler.observe(LINK, immediate);
      timers.advance(COOLDOWN_MS - 1);
      expect(wakes).toHaveLength(index + 1);
      timers.advance(1);
      expect(wakes[index + 1]).toMatchObject({ at: endedAt + COOLDOWN_MS, context: { events: 2 } });
    }
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["activity", "error", "error", "activity"]);
  });

  it("keeps a retried immediate wake immediate", () => {
    const attempts: WatcherWakeAttempt[] = ["transient", "started"];
    const { scheduler, timers, wakes } = harness({ attempt: () => attempts.shift() ?? "started" });
    scheduler.observe(LINK, settled("tool"));
    scheduler.observe(LINK, settled("file"));
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    timers.advance(WATCHER_RETRY_BASE_MS);
    expect(wakes).toHaveLength(2);
    expect(wakes[1]!.context.events).toBe(2);
  });

  it("spaces automatic checks over the time the watched turn has run, by the checks left", () => {
    const { scheduler, timers, wakes, start } = harness();
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(60 * 60_000 - 2 * WATCHER_SETTLE_DELAY_MS);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes[1]!.at).toBe(start + 60 * 60_000);
    scheduler.wakeFinished(LINK);
    const endedAt = timers.now;
    const spacing = Math.ceil((60 * 60_000) / (ALLOWANCE - 1));
    expect(spacing).toBeGreaterThan(COOLDOWN_MS);
    expect(spacing).toBeLessThan(WATCHER_SPACING_MAX_COOLDOWNS * COOLDOWN_MS);
    scheduler.observe(LINK, settled());
    timers.advance(spacing - 1);
    expect(wakes).toHaveLength(2);
    timers.advance(1);
    expect(wakes[2]!.at).toBe(endedAt + spacing);
  });

  it("caps the spacing at ten cooldowns and lets Check now ignore it", () => {
    const { scheduler, timers, wakes } = harness({ allowance: () => 2 });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(60 * 60_000);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    const endedAt = timers.now;
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SPACING_MAX_COOLDOWNS * COOLDOWN_MS - 1);
    expect(wakes).toHaveLength(2);
    timers.advance(1);
    expect(wakes[2]!.at).toBe(endedAt + WATCHER_SPACING_MAX_COOLDOWNS * COOLDOWN_MS);
    scheduler.wakeFinished(LINK);
    scheduler.requestWake(LINK, "manual");
    timers.advance(0);
    expect(wakes[3]).toMatchObject({ trigger: "manual", at: timers.now });
  });

  it("reports a used-up allowance at the plain cooldown late in a long turn", () => {
    let allowance: number = ALLOWANCE;
    const { scheduler, timers, wakes, exhausted } = harness({ allowance: () => allowance });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(60 * 60_000);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    allowance = 1;
    scheduler.wakeFinished(LINK);
    const endedAt = timers.now;
    scheduler.observe(LINK, settled());
    timers.advance(COOLDOWN_MS - 1);
    expect(exhausted).toEqual([]);
    timers.advance(1);
    expect(exhausted).toEqual([endedAt + COOLDOWN_MS]);
    expect(wakes).toHaveLength(2);
  });

  it("spaces checks of a turn that was already running when tracked from the moment it was tracked", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.track(LINK, { watchedTurnId: "turn-1", watchedRunning: true });
    const trackedAt = timers.now;
    timers.advance(60 * 60_000);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    const endedAt = timers.now;
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SPACING_MAX_COOLDOWNS * COOLDOWN_MS);
    expect(wakes[1]!.at).toBe(endedAt + Math.ceil((endedAt - trackedAt) / (ALLOWANCE - 1)));
  });

  it("starts the spacing over when the next watched turn begins", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, started("turn-1"));
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(60 * 60_000);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    const finalEndedAt = timers.now;
    scheduler.observe(LINK, started("turn-2"));
    timers.advance(WATCHER_SPACING_MAX_COOLDOWNS * COOLDOWN_MS);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["activity", "activity", "turn-end", "activity"]);
    expect(wakes[3]!.at).toBe(finalEndedAt + COOLDOWN_MS);
  });

  it("ranks an error above activity and plan when coalescing", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, plan);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes[0]!.trigger).toBe("plan");
    scheduler.wakeFinished(LINK);
    scheduler.observe(LINK, settled("tool", "failed"));
    scheduler.observe(LINK, plan);
    timers.advance(COOLDOWN_MS);
    expect(wakes[1]!.trigger).toBe("error");
  });

  it("holds the next wake until the cooldown after the previous wake ended", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    timers.advance(20_000);
    scheduler.wakeFinished(LINK);
    const endedAt = timers.now;
    timers.advance(1_000);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(1);
    timers.advance(COOLDOWN_MS - 1_000 - WATCHER_SETTLE_DELAY_MS - 1);
    expect(wakes).toHaveLength(1);
    timers.advance(1);
    expect(wakes).toHaveLength(2);
    expect(wakes[1]!.at).toBe(endedAt + COOLDOWN_MS);
  });

  it("runs a mid-turn continuation after the cooldown, within the allowance, and retries it when transient", () => {
    let allowance = 3;
    const attempts: WatcherWakeAttempt[] = ["started", "transient", "started"];
    const { scheduler, timers, wakes, exhausted } = harness({ attempt: () => attempts.shift() ?? "started", allowance: () => allowance });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.continueWake(LINK, null);
    scheduler.wakeFinished(LINK);
    const endedAt = timers.now;
    expect(scheduler.pendingEvents(LINK)).toBe(0);
    timers.advance(COOLDOWN_MS - 1);
    expect(wakes).toHaveLength(1);
    timers.advance(1);
    expect(wakes[1]).toMatchObject({ trigger: "activity", at: endedAt + COOLDOWN_MS, context: { final: false, events: 0 } });
    timers.advance(WATCHER_RETRY_BASE_MS);
    expect(wakes).toHaveLength(3);
    allowance = 1;
    scheduler.continueWake(LINK, null);
    scheduler.wakeFinished(LINK);
    timers.advance(10 * 60_000);
    expect(wakes).toHaveLength(3);
    expect(exhausted).toHaveLength(1);
  });

  it("keeps a request's further page a request, with no cooldown or budget gate, and retries it as one", () => {
    const attempts: WatcherWakeAttempt[] = ["started", "transient", "started"];
    const { scheduler, timers, wakes, exhausted } = harness({ attempt: () => attempts.shift() ?? "started", allowance: () => 1 });
    scheduler.requestWake(LINK, "initial");
    timers.advance(0);
    expect(wakes[0]).toMatchObject({ trigger: "initial", context: { continued: false } });
    scheduler.continueWake(LINK, null, "initial");
    scheduler.wakeFinished(LINK);
    timers.advance(0);
    expect(wakes[1]).toMatchObject({ trigger: "initial", context: { final: false, continued: true } });
    timers.advance(WATCHER_RETRY_BASE_MS);
    expect(wakes[2]).toMatchObject({ trigger: "initial", context: { continued: true } });
    scheduler.continueWake(LINK, null, "initial");
    scheduler.requestWake(LINK, "manual");
    scheduler.wakeFinished(LINK);
    timers.advance(0);
    expect(wakes[3]).toMatchObject({ trigger: "manual", context: { continued: false } });
    expect(exhausted).toHaveLength(0);
  });

  it("queues another final pass of the same turn as a continuation, even after the turn's final pass ran", () => {
    const { scheduler, timers, wakes } = harness({ allowance: () => 1 });
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.continueWake(LINK, "turn-1");
    scheduler.wakeFinished(LINK);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.map(({ trigger, context }) => [trigger, context.watchedTurnId])).toEqual([["turn-end", "turn-1"], ["turn-end", "turn-1"]]);
    scheduler.wakeFinished(LINK);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(10 * 60_000);
    expect(wakes).toHaveLength(2);
  });

  it("uses the settle delay when it ends after the cooldown", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(COOLDOWN_MS + 10_000);
    const observedAt = timers.now;
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes[1]!.at).toBe(observedAt + WATCHER_SETTLE_DELAY_MS);
  });

  it("accumulates events while a wake is in flight or the watcher is busy", () => {
    const { scheduler, timers, wakes, state } = harness();
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(1);
    for (let index = 0; index < 5; index += 1) scheduler.observe(LINK, settled());
    timers.advance(10 * 60_000);
    expect(wakes).toHaveLength(1);
    expect(scheduler.pendingEvents(LINK)).toBe(5);
    state.busy = true;
    scheduler.wakeFinished(LINK);
    timers.advance(COOLDOWN_MS + WATCHER_RECHECK_MS * 3);
    expect(wakes).toHaveLength(1);
    state.busy = false;
    timers.advance(WATCHER_RECHECK_MS);
    expect(wakes).toHaveLength(2);
    expect(wakes[1]!.context.events).toBe(5);
  });

  it("reserves the last allowance unit for the final pass and reports exhaustion once", () => {
    let allowance = 2;
    const { scheduler, timers, wakes, exhausted } = harness({ allowance: () => allowance });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(1);
    allowance = 1;
    scheduler.wakeFinished(LINK);
    scheduler.observe(LINK, settled());
    timers.advance(COOLDOWN_MS);
    scheduler.observe(LINK, settled());
    timers.advance(COOLDOWN_MS);
    expect(wakes).toHaveLength(1);
    expect(exhausted).toHaveLength(1);
    expect(scheduler.pendingEvents(LINK)).toBe(2);

    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(2);
    expect(wakes[1]).toMatchObject({ trigger: "turn-end", context: { final: true, watchedTurnId: "turn-1", events: 2 } });
  });

  it("runs the final pass while paused for the wake budget, but not while paused by the user", () => {
    const { scheduler, timers, wakes } = harness({ allowance: () => 1 });
    scheduler.observe(LINK, started());
    scheduler.pause(LINK, { finalPass: true });
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["turn-end"]);

    scheduler.wakeFinished(LINK);
    scheduler.observe(LINK, started("turn-2"));
    scheduler.pause(LINK);
    scheduler.onWatchedTurnSettled(LINK, "turn-2");
    timers.advance(10 * 60_000);
    expect(wakes).toHaveLength(1);
    scheduler.resume(LINK);
    timers.advance(0);
    expect(wakes[1]).toMatchObject({ trigger: "turn-end", context: { watchedTurnId: "turn-2" } });
  });

  it("runs the final pass once per watched turn and lets resume re-grant mid-turn wakes", () => {
    let allowance = 1;
    const { scheduler, timers, wakes, exhausted } = harness({ allowance: () => allowance });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(exhausted).toHaveLength(1);
    allowance = ALLOWANCE;
    scheduler.resume(LINK);
    timers.advance(0);
    expect(wakes).toHaveLength(1);
    scheduler.wakeFinished(LINK);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(60_000);
    expect(wakes.filter(({ trigger }) => trigger === "turn-end")).toHaveLength(1);
  });

  it("defers due wakes while the user's own watcher turn is active", () => {
    const { scheduler, timers, wakes } = harness();
    let userTurnActive = true;
    scheduler.deferWhile(LINK, () => userTurnActive);
    scheduler.observe(LINK, settled());
    timers.advance(5 * 60_000);
    expect(wakes).toHaveLength(0);
    expect(scheduler.pendingEvents(LINK)).toBe(1);
    userTurnActive = false;
    scheduler.poke(LINK);
    timers.advance(0);
    expect(wakes).toHaveLength(1);

    scheduler.wakeFinished(LINK);
    userTurnActive = true;
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(60_000);
    expect(wakes).toHaveLength(1);
    userTurnActive = false;
    timers.advance(WATCHER_RECHECK_MS);
    expect(wakes[1]!.trigger).toBe("turn-end");
    scheduler.deferWhile(LINK, null);
  });

  it("marks the watched chat quiet after ten minutes without output, once", () => {
    const { scheduler, timers, quiet, start } = harness();
    scheduler.observe(LINK, started());
    timers.advance(5 * 60_000);
    scheduler.observe(LINK, text);
    const lastOutput = timers.now;
    timers.advance(WATCHER_QUIET_AFTER_MS - WATCHER_STALL_TICK_MS);
    expect(quiet).toEqual([]);
    timers.advance(2 * WATCHER_STALL_TICK_MS);
    expect(quiet).toHaveLength(1);
    expect(quiet[0]! - lastOutput).toBeGreaterThanOrEqual(WATCHER_QUIET_AFTER_MS);
    expect(quiet[0]! - lastOutput).toBeLessThan(WATCHER_QUIET_AFTER_MS + WATCHER_STALL_TICK_MS);
    timers.advance(60 * 60_000);
    expect(quiet).toHaveLength(1);

    scheduler.observe(LINK, reasoning);
    timers.advance(WATCHER_QUIET_AFTER_MS + WATCHER_STALL_TICK_MS);
    expect(quiet).toHaveLength(2);
    expect(start).toBeLessThan(quiet[0]!);
  });

  it("does not mark quiet when the watched turn is not running", () => {
    const { scheduler, timers, quiet } = harness();
    scheduler.observe(LINK, started());
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(60 * 60_000);
    expect(quiet).toEqual([]);
    scheduler.track("link-2", { watchedTurnId: "turn-9", watchedRunning: true });
    timers.advance(WATCHER_QUIET_AFTER_MS + WATCHER_STALL_TICK_MS);
    expect(quiet).toHaveLength(1);
  });

  it("retries transient failures with backoff and keeps the events", () => {
    const attempts: WatcherWakeAttempt[] = ["transient", "transient", "started"];
    const { scheduler, timers, wakes } = harness({ attempt: () => attempts.shift() ?? "started" });
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(1);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_RETRY_BASE_MS - 1);
    expect(wakes).toHaveLength(1);
    timers.advance(1);
    expect(wakes).toHaveLength(2);
    expect(wakes[1]!.context.events).toBe(2);
    timers.advance(2 * WATCHER_RETRY_BASE_MS - 1);
    expect(wakes).toHaveLength(2);
    timers.advance(1);
    expect(wakes).toHaveLength(3);
    expect(wakes[2]!.context.events).toBe(2);
    expect(scheduler.pendingEvents(LINK)).toBe(0);
  });

  it("treats a thrown or rejected wake as transient and reports the error", async () => {
    let mode: "throw" | "reject" | "ok" = "throw";
    const { scheduler, timers, wakes, errors } = harness({
      attempt: () => {
        if (mode === "throw") throw new Error("held");
        if (mode === "reject") return Promise.reject(new Error("closing"));
        return Promise.resolve("started");
      },
    });
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(errors).toHaveLength(1);
    mode = "reject";
    timers.advance(WATCHER_RETRY_BASE_MS);
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toHaveLength(2);
    mode = "ok";
    timers.advance(2 * WATCHER_RETRY_BASE_MS);
    await Promise.resolve();
    expect(wakes).toHaveLength(3);
    scheduler.observe(LINK, settled());
    timers.advance(60_000);
    expect(wakes).toHaveLength(3);
  });

  it("retries a transient final pass", () => {
    const attempts: WatcherWakeAttempt[] = ["transient", "started"];
    const { scheduler, timers, wakes } = harness({ attempt: () => attempts.shift() ?? "started" });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS + WATCHER_RETRY_BASE_MS);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["activity", "turn-end"]);
  });

  it("keeps a final pass whose attempt paused the link due until resume", () => {
    const attempts: WatcherWakeAttempt[] = ["started", "paused", "started"];
    let paused = false;
    const { scheduler, timers, wakes } = harness({
      attempt: () => {
        const attempt = attempts.shift() ?? "started";
        if (attempt === "paused") {
          paused = true;
          scheduler.pause(LINK);
        }
        return attempt;
      },
    });
    scheduler.observe(LINK, started());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(paused).toBe(true);
    timers.advance(10 * 60_000);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["activity", "turn-end"]);
    scheduler.resume(LINK);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.map(({ trigger, context }) => [trigger, context.watchedTurnId]))
      .toEqual([["activity", "turn-1"], ["turn-end", "turn-1"], ["turn-end", "turn-1"]]);
  });

  it("keeps an ended turn's final pass when the next turn starts and ends before it ran", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, started("turn-1"));
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(1);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.observe(LINK, started("turn-2"));
    scheduler.onWatchedTurnSettled(LINK, "turn-2");
    scheduler.wakeFinished(LINK);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.filter(({ trigger }) => trigger === "turn-end").map(({ context }) => context.watchedTurnId))
      .toEqual(["turn-1", "turn-2"]);
  });

  it("keeps the next turn's activity while a previous final check starts and retries", () => {
    const attempts: WatcherWakeAttempt[] = ["transient", "started", "started"];
    const { scheduler, timers, wakes } = harness({ attempt: () => attempts.shift() ?? "started" });
    scheduler.observe(LINK, started());
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.observe(LINK, started("turn-2"));
    timers.advance(WATCHER_SETTLE_DELAY_MS + WATCHER_RETRY_BASE_MS);
    expect(scheduler.pendingEvents(LINK)).toBe(1);
    scheduler.wakeFinished(LINK);
    timers.advance(COOLDOWN_MS);
    expect(wakes.map(({ trigger, context }) => [trigger, context.watchedTurnId])).toEqual([
      ["turn-end", "turn-1"], ["turn-end", "turn-1"], ["activity", "turn-2"],
    ]);
    expect(wakes.at(-1)?.context.events).toBe(1);
  });

  it("honors a review of a new turn queued behind the previous turn's final check", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, started());
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.observe(LINK, started("turn-2"));
    scheduler.requestWake(LINK, "initial");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.wakeFinished(LINK);
    timers.advance(0);
    expect(wakes.map(({ trigger, context }) => [trigger, context.watchedTurnId])).toEqual([
      ["turn-end", "turn-1"], ["initial", "turn-2"],
    ]);
    scheduler.wakeFinished(LINK);
    timers.advance(COOLDOWN_MS * 2);
    expect(wakes).toHaveLength(2);
  });

  it("keeps a requested review when a final check is already accounted for", () => {
    const { scheduler, timers, wakes } = harness({ attempt: () => wakes.length === 1 ? "skipped" : "started" });
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    scheduler.requestWake(LINK, "initial");
    scheduler.requestWake(LINK, "manual");
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes.at(-1)).toMatchObject({ trigger: "initial", context: { watchedTurnId: "turn-1" } });
  });

  it("preserves an explicit review when Check now arrives during its first route attempt", async () => {
    const { scheduler, timers, wakes } = harness({
      attempt: () => wakes.length === 1 ? Promise.resolve("transient") : "started",
    });
    scheduler.track(LINK, { watchedTurnId: "turn-1" });
    scheduler.requestWake(LINK, "initial");
    timers.advance(0);
    scheduler.requestWake(LINK, "manual");
    await Promise.resolve();
    timers.advance(WATCHER_RETRY_BASE_MS);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["initial", "initial"]);
  });

  it("holds an already-paused check without spinning until the scheduler is resumed", () => {
    const { scheduler, timers, wakes } = harness({ attempt: () => wakes.length === 1 ? "paused" : "started" });
    scheduler.requestWake(LINK, "initial");
    timers.advance(60_000);
    expect(wakes).toHaveLength(1);
    scheduler.resume(LINK);
    timers.advance(0);
    expect(wakes).toHaveLength(2);
  });

  it("restores a paused review on resume without a new watched event", () => {
    const { scheduler, timers, wakes } = harness({
      attempt: () => {
        if (wakes.length > 1) return "started";
        scheduler.pause(LINK);
        return "paused";
      },
    });
    scheduler.requestWake(LINK, "initial");
    timers.advance(0);
    scheduler.resume(LINK);
    timers.advance(0);
    expect(wakes.map(({ trigger }) => trigger)).toEqual(["initial", "initial"]);
  });

  it("reports pending-count changes when a wake consumes events and when a retry puts them back", () => {
    const attempts: WatcherWakeAttempt[] = ["transient", "started"];
    const timers = new ClockedScheduler();
    const changes: number[] = [];
    const scheduler: WatcherWakeScheduler = new WatcherWakeScheduler({
      scheduler: timers,
      clock: () => timers.now,
      onWake: () => attempts.shift() ?? "started",
      onQuiet: () => undefined,
      isBusy: () => false,
      allowance: () => ALLOWANCE,
      onPendingChanged: (linkId) => changes.push(scheduler.pendingEvents(linkId)),
    });
    scheduler.observe(LINK, settled());
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    timers.advance(WATCHER_RETRY_BASE_MS);
    expect(changes).toEqual([0, 2, 0]);
    scheduler.track(LINK, { watchedTurnId: "turn-1", live: DEFAULT_WATCHER_SHARING });
    scheduler.observe(LINK, settled());
    scheduler.observe(LINK, started("turn-2"));
    expect(changes).toEqual([0, 2, 0, 0]);
  });

  it("drops events a skipped wake covered without cooling down", () => {
    const { scheduler, timers, wakes } = harness({ attempt: () => "skipped" });
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(scheduler.pendingEvents(LINK)).toBe(0);
    scheduler.observe(LINK, settled());
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(wakes).toHaveLength(2);
  });

  it("runs Check now without the settle delay, cooldown or budget gate", () => {
    const { scheduler, timers, wakes } = harness({ allowance: () => 1 });
    scheduler.requestWake(LINK, "manual");
    timers.advance(0);
    expect(wakes[0]).toMatchObject({ trigger: "manual", at: timers.now });
    scheduler.wakeFinished(LINK);
    scheduler.requestWake(LINK, "initial");
    timers.advance(0);
    expect(wakes[1]!.trigger).toBe("initial");
  });

  it("does not wake while paused but keeps counting, and wakes after resume", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.pause(LINK);
    scheduler.observe(LINK, settled());
    scheduler.requestWake(LINK, "manual");
    timers.advance(10 * 60_000);
    expect(wakes).toHaveLength(0);
    expect(scheduler.pendingEvents(LINK)).toBe(1);
    scheduler.resume(LINK);
    timers.advance(0);
    expect(wakes).toHaveLength(1);
  });

  it("re-arms the budget notice when a new watched turn starts", () => {
    const { scheduler, timers, exhausted } = harness({ allowance: () => 1 });
    scheduler.observe(LINK, started("turn-1"));
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    scheduler.observe(LINK, started("turn-2"));
    timers.advance(WATCHER_SETTLE_DELAY_MS);
    expect(exhausted).toHaveLength(2);
  });

  it("clears every timer on forget and dispose and ignores later calls", () => {
    const { scheduler, timers, wakes } = harness();
    scheduler.observe(LINK, started());
    scheduler.observe("link-2", started());
    expect(timers.callbacks.size).toBeGreaterThan(0);
    scheduler.forget(LINK);
    scheduler.dispose();
    expect(timers.callbacks.size).toBe(0);
    expect(scheduler.observe(LINK, settled())).toBe(false);
    scheduler.onWatchedTurnSettled(LINK, "turn-1");
    timers.advance(60 * 60_000);
    expect(wakes).toEqual([]);
  });
});
