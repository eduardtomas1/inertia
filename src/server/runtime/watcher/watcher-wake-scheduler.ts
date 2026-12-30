import type { AgentActivity, RuntimeMutationEvent } from "../../../shared/contracts";
import { WATCHER_BUDGET_LIMITS, type WatcherSharing } from "../../../shared/watcher-policy";
import type { WatcherWakeTrigger } from "../../../shared/watcher";
import type { DeltaTimerScheduler } from "../turns/turn-stream-coalescer";
import { WATCHER_EVENT_KINDS } from "./watcher-digest";

export const WATCHER_SETTLE_DELAY_MS = 2_000;
export const WATCHER_STALL_TICK_MS = 60_000;
export const WATCHER_QUIET_AFTER_MS = 10 * 60_000;
export const WATCHER_RETRY_BASE_MS = 5_000;
export const WATCHER_RETRY_MAX_MS = 120_000;
export const WATCHER_RECHECK_MS = 5_000;
export const WATCHER_ACCUMULATE_MIN = 6;
export const WATCHER_ACCUMULATE_AGE_COOLDOWNS = 3;
export const WATCHER_SPACING_MAX_COOLDOWNS = 10;

export type WatcherWakeAttempt = "started" | "skipped" | "transient" | "paused";

export interface WatcherWakeContext {
  final: boolean;
  watchedTurnId: string | null;
  events: number;
  continued: boolean;
}

export interface WatcherWakeSchedulerDependencies {
  scheduler: DeltaTimerScheduler;
  clock: () => number;
  onWake(
    linkId: string,
    trigger: WatcherWakeTrigger,
    context: WatcherWakeContext,
  ): WatcherWakeAttempt | Promise<WatcherWakeAttempt>;
  onQuiet(linkId: string): void;
  isBusy(linkId: string): boolean;
  allowance(linkId: string): number;
  onBudgetExhausted?(linkId: string): void;
  onPendingChanged?(linkId: string): void;
  cooldownMs?(linkId: string): number;
  onError?(linkId: string, error: unknown): void;
  settleDelayMs?: number;
  stallTickMs?: number;
  quietAfterMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  recheckMs?: number;
}

interface WatcherTrackOptions {
  watchedTurnId?: string | null;
  watchedRunning?: boolean;
  lastOutputAt?: number;
  live?: WatcherSharing | null;
}

type ActivityTrigger = Extract<WatcherWakeTrigger, "activity" | "plan" | "error">;
type RequestTrigger = Extract<WatcherWakeTrigger, "manual" | "initial">;

const TRIGGER_RANK: Readonly<Record<ActivityTrigger, number>> = { plan: 1, activity: 2, error: 3 };
const ACCUMULATING_KINDS: ReadonlySet<AgentActivity["kind"]> = new Set(["tool", "command"]);
export const WATCHER_MAX_PENDING_FINALS = 2;
const MAX_DONE_FINALS = 4;
const OUTPUT_EVENTS: ReadonlySet<RuntimeMutationEvent["type"]> = new Set([
  "agent.started", "agent.text", "agent.text.replaced", "agent.reasoning", "agent.commentary.persisted",
  "agent.activity", "agent.plan.updated", "agent.subagent.updated",
]);

interface PendingWork {
  pending: number;
  firstPendingAt: number | null;
  trigger: ActivityTrigger | null;
  immediate: boolean;
  continuation: boolean;
}

interface WakeRequest {
  trigger: RequestTrigger;
  turnId: string | null;
  continued: boolean;
}

interface LinkState {
  live: WatcherSharing | null;
  work: PendingWork;
  request: WakeRequest | null;
  finals: FinalPass[];
  finalDoneTurnIds: string[];
  watchedTurnId: string | null;
  watchedRunning: boolean;
  turnStartedAt: number;
  lastWakeTurnId: string | null;
  lastWakeEndAt: number | null;
  inFlight: boolean;
  paused: { finalPass: boolean } | null;
  defer: (() => boolean) | null;
  retryAttempt: number;
  retryAt: number | null;
  wakeTimer: unknown;
  lastOutputAt: number;
  quiet: boolean;
  stallTimer: unknown;
  budgetNotified: boolean;
}

interface FinalPass {
  turnId: string;
  requestedAt: number;
}

type WakeKind = "final" | "request" | "pending";

interface Consumed {
  work: PendingWork;
  request: WakeRequest | null;
  turnId: string | null;
  final: FinalPass | null;
}

function emptyWork(): PendingWork {
  return { pending: 0, firstPendingAt: null, trigger: null, immediate: false, continuation: false };
}

function mergeRequest(earlier: WakeRequest | null, later: WakeRequest | null): WakeRequest | null {
  if (earlier?.trigger === "initial" && !earlier.continued && later?.trigger === "manual" && earlier.turnId === later.turnId) {
    return earlier;
  }
  return later ?? earlier;
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as { then?: unknown } | null)?.then === "function";
}

export class WatcherWakeScheduler {
  readonly #deps: WatcherWakeSchedulerDependencies;
  readonly #links = new Map<string, LinkState>();
  readonly #settleDelayMs: number;
  readonly #stallTickMs: number;
  readonly #quietAfterMs: number;
  readonly #retryBaseMs: number;
  readonly #retryMaxMs: number;
  readonly #recheckMs: number;
  #disposed = false;

  constructor(dependencies: WatcherWakeSchedulerDependencies) {
    this.#deps = dependencies;
    this.#settleDelayMs = dependencies.settleDelayMs ?? WATCHER_SETTLE_DELAY_MS;
    this.#stallTickMs = dependencies.stallTickMs ?? WATCHER_STALL_TICK_MS;
    this.#quietAfterMs = dependencies.quietAfterMs ?? WATCHER_QUIET_AFTER_MS;
    this.#retryBaseMs = dependencies.retryBaseMs ?? WATCHER_RETRY_BASE_MS;
    this.#retryMaxMs = dependencies.retryMaxMs ?? WATCHER_RETRY_MAX_MS;
    this.#recheckMs = dependencies.recheckMs ?? WATCHER_RECHECK_MS;
  }

  track(linkId: string, options: WatcherTrackOptions = {}): void {
    const state = this.#state(linkId);
    if (!state) return;
    if (options.watchedTurnId !== undefined) state.watchedTurnId = options.watchedTurnId;
    if (options.watchedRunning !== undefined) state.watchedRunning = options.watchedRunning;
    if (options.live !== undefined) {
      state.live = options.live;
      if (state.work.pending) this.#schedule(linkId, state);
    }
    if (options.lastOutputAt !== undefined) state.lastOutputAt = options.lastOutputAt;
    if (state.watchedRunning) this.#startStall(linkId, state);
    else this.#stopStall(state);
  }

  observe(linkId: string, event: RuntimeMutationEvent): boolean {
    const state = this.#state(linkId);
    if (!state) return false;
    if (!OUTPUT_EVENTS.has(event.type)) return false;
    const now = this.#deps.clock();
    state.lastOutputAt = now;
    state.quiet = false;
    let trigger: ActivityTrigger | null = null;
    let accumulating = false;
    if (event.type === "agent.started") {
      if (event.turnId !== state.watchedTurnId) {
        if (state.watchedTurnId !== null) {
          const pending = state.work.pending;
          state.work = emptyWork();
          if (state.live && pending) this.#deps.onPendingChanged?.(linkId);
        }
        state.watchedTurnId = event.turnId;
        state.turnStartedAt = now;
        state.budgetNotified = false;
      }
      state.watchedRunning = true;
      if (!state.live) trigger = "activity";
    } else if (event.type === "agent.activity") {
      const { activity } = event;
      if (activity.status !== "running" && WATCHER_EVENT_KINDS.has(activity.kind)) {
        trigger = activity.kind === "error" || activity.status === "failed" ? "error" : "activity";
        accumulating = trigger === "activity" && ACCUMULATING_KINDS.has(activity.kind);
      }
    } else if (event.type === "agent.plan.updated") {
      trigger = "plan";
    } else if (state.live?.partialReplies && state.watchedRunning && !state.work.immediate) {
      const reply = event.type === "agent.text" ? event
        : event.type === "agent.text.replaced" || event.type === "agent.commentary.persisted" ? event.message : null;
      if (reply && reply.turnId === state.watchedTurnId && /\S/u.test("text" in reply ? reply.text : reply.content)) {
        trigger = "activity";
      }
    }
    if (state.watchedRunning) this.#startStall(linkId, state);
    if (!trigger) return false;
    const { work } = state;
    work.pending += 1;
    work.firstPendingAt ??= now;
    work.immediate ||= !accumulating;
    if (!work.trigger || TRIGGER_RANK[trigger] > TRIGGER_RANK[work.trigger]) work.trigger = trigger;
    this.#schedule(linkId, state);
    return true;
  }

  onWatchedTurnSettled(linkId: string, turnId: string): void {
    const state = this.#state(linkId);
    if (!state) return;
    if (state.watchedTurnId === null || state.watchedTurnId === turnId) {
      state.watchedTurnId = turnId;
      state.watchedRunning = false;
      this.#stopStall(state);
    }
    if (state.finalDoneTurnIds.includes(turnId) || state.finals.some((final) => final.turnId === turnId)) return;
    state.finals.push({ turnId, requestedAt: this.#deps.clock() });
    if (state.finals.length > WATCHER_MAX_PENDING_FINALS) {
      state.finals.splice(0, state.finals.length - WATCHER_MAX_PENDING_FINALS);
    }
    this.#schedule(linkId, state);
  }

  requestWake(linkId: string, trigger: RequestTrigger): void {
    const state = this.#state(linkId);
    if (!state) return;
    state.request = mergeRequest(state.request, { trigger, turnId: state.watchedTurnId, continued: false });
    state.retryAt = null;
    this.#schedule(linkId, state);
  }

  continueWake(
    linkId: string,
    finalTurnId: string | null,
    request: RequestTrigger | null = null,
    turnId?: string,
  ): void {
    const state = this.#state(linkId);
    if (!state) return;
    if (finalTurnId === null && request !== null) {
      state.request ??= { trigger: request, turnId: turnId ?? state.watchedTurnId, continued: true };
    } else if (finalTurnId === null) {
      if (turnId !== undefined && turnId !== state.watchedTurnId) return;
      state.work.continuation = true;
    } else if (!state.finals.some(({ turnId }) => turnId === finalTurnId)) {
      state.finals.unshift({ turnId: finalTurnId, requestedAt: this.#deps.clock() });
      state.finalDoneTurnIds = state.finalDoneTurnIds.filter((turnId) => turnId !== finalTurnId);
    }
    this.#schedule(linkId, state);
  }

  deferWhile(linkId: string, predicate: (() => boolean) | null): void {
    const state = this.#state(linkId);
    if (!state) return;
    state.defer = predicate;
    this.#schedule(linkId, state);
  }

  wakeFinished(linkId: string): void {
    const state = this.#links.get(linkId);
    if (!state || this.#disposed) return;
    state.inFlight = false;
    state.lastWakeEndAt = this.#deps.clock();
    this.#schedule(linkId, state);
  }

  poke(linkId: string): void {
    const state = this.#links.get(linkId);
    if (state && !this.#disposed) this.#schedule(linkId, state);
  }

  pause(linkId: string, options: { finalPass?: boolean } = {}): void {
    const state = this.#state(linkId);
    if (!state) return;
    state.paused = { finalPass: options.finalPass === true };
    this.#schedule(linkId, state);
  }

  resume(linkId: string): void {
    const state = this.#state(linkId);
    if (!state) return;
    state.paused = null;
    state.budgetNotified = false;
    state.retryAttempt = 0;
    state.retryAt = null;
    this.#schedule(linkId, state);
  }

  pendingEvents(linkId: string): number {
    return this.#links.get(linkId)?.work.pending ?? 0;
  }

  forget(linkId: string): void {
    const state = this.#links.get(linkId);
    if (!state) return;
    this.#clearWake(state);
    this.#stopStall(state);
    this.#links.delete(linkId);
  }

  dispose(): void {
    this.#disposed = true;
    for (const linkId of this.#links.keys()) this.forget(linkId);
  }

  #state(linkId: string): LinkState | null {
    if (this.#disposed) return null;
    let state = this.#links.get(linkId);
    if (!state) {
      state = {
        live: null,
        work: emptyWork(),
        request: null,
        finals: [],
        finalDoneTurnIds: [],
        watchedTurnId: null,
        watchedRunning: false,
        turnStartedAt: this.#deps.clock(),
        lastWakeTurnId: null,
        lastWakeEndAt: null,
        inFlight: false,
        paused: null,
        defer: null,
        retryAttempt: 0,
        retryAt: null,
        wakeTimer: null,
        lastOutputAt: this.#deps.clock(),
        quiet: false,
        stallTimer: null,
        budgetNotified: false,
      };
      this.#links.set(linkId, state);
    }
    return state;
  }

  #cooldown(linkId: string): number {
    const value = this.#deps.cooldownMs?.(linkId);
    return typeof value === "number" && Number.isFinite(value) && value >= 0
      ? value
      : WATCHER_BUDGET_LIMITS.cooldownSeconds.default * 1_000;
  }

  #cooldownEnd(linkId: string, state: LinkState): number {
    if (state.lastWakeEndAt === null || (state.live && state.lastWakeTurnId !== state.watchedTurnId)) return 0;
    const cooldown = this.#cooldown(linkId);
    const checksLeft = this.#deps.allowance(linkId) - 1;
    if (checksLeft < 1) return state.lastWakeEndAt + cooldown;
    const spread = Math.ceil(Math.max(0, state.lastWakeEndAt - state.turnStartedAt) / checksLeft);
    return state.lastWakeEndAt + Math.min(WATCHER_SPACING_MAX_COOLDOWNS * cooldown, Math.max(cooldown, spread));
  }

  #next(linkId: string, state: LinkState): { kind: WakeKind; at: number } | null {
    const final = state.finals[0];
    if (final && (!state.paused || state.paused.finalPass)) {
      return { kind: "final", at: Math.max(final.requestedAt + this.#settleDelayMs, state.retryAt ?? 0) };
    }
    if (state.paused) return null;
    if (state.request) return { kind: "request", at: Math.max(this.#deps.clock(), state.retryAt ?? 0) };
    const { work } = state;
    const waiting = work.pending > 0 && work.firstPendingAt !== null;
    if (!waiting && !work.continuation) return null;
    const cooldownEnd = this.#cooldownEnd(linkId, state);
    const settledAt = waiting && work.firstPendingAt !== null ? work.firstPendingAt + this.#settleDelayMs : 0;
    const gatheredAt = !waiting || work.firstPendingAt === null || work.immediate || work.continuation || state.live?.activities
      || work.pending >= WATCHER_ACCUMULATE_MIN
      ? 0
      : work.firstPendingAt + WATCHER_ACCUMULATE_AGE_COOLDOWNS * this.#cooldown(linkId);
    return { kind: "pending", at: Math.max(cooldownEnd, settledAt, gatheredAt, state.retryAt ?? 0) };
  }

  #clearWake(state: LinkState): void {
    if (state.wakeTimer !== null) this.#deps.scheduler.clearTimeout(state.wakeTimer);
    state.wakeTimer = null;
  }

  #schedule(linkId: string, state: LinkState, at?: number): void {
    this.#clearWake(state);
    if (this.#disposed || state.inFlight) return;
    const due = at ?? this.#next(linkId, state)?.at;
    if (due === undefined) return;
    const delay = Math.max(0, due - this.#deps.clock());
    state.wakeTimer = this.#deps.scheduler.setTimeout(() => this.#fire(linkId), delay);
  }

  #fire(linkId: string): void {
    const state = this.#links.get(linkId);
    if (!state || this.#disposed) return;
    state.wakeTimer = null;
    if (state.inFlight) return;
    const next = this.#next(linkId, state);
    if (!next) return;
    const now = this.#deps.clock();
    if (now < next.at) {
      this.#schedule(linkId, state, next.at);
      return;
    }
    if (this.#deps.isBusy(linkId) || state.defer?.() === true) {
      this.#schedule(linkId, state, now + this.#recheckMs);
      return;
    }
    if (next.kind === "pending" && this.#deps.allowance(linkId) <= 1) {
      if (!state.budgetNotified) {
        state.budgetNotified = true;
        this.#deps.onBudgetExhausted?.(linkId);
      }
      return;
    }
    this.#run(linkId, state, next.kind);
  }

  #run(linkId: string, state: LinkState, kind: WakeKind): void {
    const final = kind === "final" ? state.finals.shift() ?? null : null;
    const turnId = final?.turnId ?? state.request?.turnId ?? state.watchedTurnId;
    const work = turnId === state.watchedTurnId ? state.work : emptyWork();
    const request = kind === "request" || state.request?.turnId === turnId ? state.request : null;
    const consumed: Consumed = { turnId, final, work, request };
    const newReview = request?.trigger === "initial" && !request.continued;
    const trigger: WatcherWakeTrigger = final && !newReview ? "turn-end" : request?.trigger ?? work.trigger ?? "activity";
    const context: WatcherWakeContext = {
      final: final !== null,
      watchedTurnId: turnId,
      events: work.pending,
      continued: !final && request?.continued === true,
    };
    if (work === state.work) state.work = emptyWork();
    if (request) state.request = null;
    if (final) {
      state.finalDoneTurnIds.push(final.turnId);
      if (state.finalDoneTurnIds.length > MAX_DONE_FINALS) state.finalDoneTurnIds.shift();
    }
    state.inFlight = true;
    if (work.pending > 0) this.#deps.onPendingChanged?.(linkId);
    let result: WatcherWakeAttempt | Promise<WatcherWakeAttempt>;
    try {
      result = this.#deps.onWake(linkId, trigger, context);
    } catch (error) {
      this.#settleAttempt(linkId, state, consumed, "transient", error);
      return;
    }
    if (isPromiseLike(result)) {
      void result.then(
        (attempt) => this.#settleAttempt(linkId, state, consumed, attempt),
        (error: unknown) => this.#settleAttempt(linkId, state, consumed, "transient", error),
      );
    } else {
      this.#settleAttempt(linkId, state, consumed, result);
    }
  }

  #settleAttempt(
    linkId: string,
    state: LinkState,
    consumed: Consumed,
    attempt: WatcherWakeAttempt,
    error?: unknown,
  ): void {
    if (this.#disposed || this.#links.get(linkId) !== state) return;
    if (error !== undefined) this.#deps.onError?.(linkId, error);
    if (attempt === "started") {
      state.lastWakeTurnId = consumed.turnId;
      state.retryAttempt = 0;
      state.retryAt = null;
      return;
    }
    state.inFlight = false;
    const retry = attempt === "transient" || attempt === "paused";
    if (attempt === "paused" && (!state.paused || consumed.final)) state.paused = { finalPass: false };
    if (retry) this.#restoreFinal(state, consumed.final);
    if (retry || consumed.final) state.request = mergeRequest(consumed.request, state.request);
    if (retry && consumed.turnId === state.watchedTurnId) {
      const { work } = state;
      const previous = consumed.work;
      work.pending += previous.pending;
      if (previous.firstPendingAt !== null) {
        work.firstPendingAt = Math.min(work.firstPendingAt ?? previous.firstPendingAt, previous.firstPendingAt);
      }
      if (previous.trigger && (!work.trigger || TRIGGER_RANK[previous.trigger] > TRIGGER_RANK[work.trigger])) {
        work.trigger = previous.trigger;
      }
      work.immediate ||= previous.immediate;
      work.continuation ||= previous.continuation;
      if (previous.pending > 0) this.#deps.onPendingChanged?.(linkId);
    }
    if (attempt === "transient") {
      state.retryAttempt += 1;
      const delay = Math.min(this.#retryMaxMs, this.#retryBaseMs * 2 ** (state.retryAttempt - 1));
      state.retryAt = this.#deps.clock() + delay;
    } else {
      state.retryAttempt = 0;
      state.retryAt = null;
    }
    this.#schedule(linkId, state);
  }

  #restoreFinal(state: LinkState, final: FinalPass | null): void {
    if (!final || state.finals.some(({ turnId }) => turnId === final.turnId)) return;
    state.finals.unshift(final);
    state.finalDoneTurnIds = state.finalDoneTurnIds.filter((turnId) => turnId !== final.turnId);
  }

  #startStall(linkId: string, state: LinkState): void {
    if (state.stallTimer !== null || this.#disposed) return;
    state.stallTimer = this.#deps.scheduler.setTimeout(() => this.#stallTick(linkId), this.#stallTickMs);
  }

  #stopStall(state: LinkState): void {
    if (state.stallTimer !== null) this.#deps.scheduler.clearTimeout(state.stallTimer);
    state.stallTimer = null;
  }

  #stallTick(linkId: string): void {
    const state = this.#links.get(linkId);
    if (!state || this.#disposed) return;
    state.stallTimer = null;
    if (!state.watchedRunning || state.quiet) return;
    if (this.#deps.clock() - state.lastOutputAt >= this.#quietAfterMs) {
      state.quiet = true;
      this.#deps.onQuiet(linkId);
      return;
    }
    this.#startStall(linkId, state);
  }
}
