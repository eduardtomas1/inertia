import type { PullRequestIdentity } from "../../shared/pull-request-follow";
import { followFailure, readFollowedPullRequest } from "../git/github-pull-request-follow";
import {
  failedFollow, FOLLOW_INTERVAL_MS, observeFollow, type PullRequestObservation, type StoredFollow,
} from "../git/pull-request-follow-state";
import { GitError } from "../git/types";
import type { PullRequestFollowRepository, Subscription } from "../persistence/pull-request-follow-repository";
import { RestrictedCliError } from "../restricted-cli-runner";
import { RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../runtime-errors";

const MAX_PARALLEL_READS = 2;
const READ_TIMEOUT_MS = 60_000;
const MIN_SWEEP_DELAY_MS = 1_000;
const RETRY_DELAY_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;

interface Dependencies {
  repository: PullRequestFollowRepository;
  cwd: string;
  signal: AbortSignal;
  track<T>(operation: () => Promise<T>): Promise<T>;
  databaseAvailable?(): boolean;
  publish(conversationId: string): void;
  cleanupFailed?: () => void;
  read?: typeof readFollowedPullRequest;
}

interface ReadOptions {
  signal: AbortSignal;
  deadlineAt: number;
}

type Consumer = ReadOptions & ({ action: "follow" } | { action: "refresh"; subscription: Subscription });

interface Flight {
  controller: AbortController;
  timeoutAt: number;
  background: boolean;
  consumers: Set<Consumer>;
  links: Subscription[];
  result: Promise<PullRequestObservation>;
}

function key(identity: PullRequestIdentity): string {
  return `${identity.host}/${identity.repository.toLowerCase()}#${identity.number}`;
}

function matches(data: StoredFollow, value: PullRequestObservation): boolean {
  return data.nodeId === value.nodeId
    && (value.state !== "open" || data.headRepository.toLowerCase() === value.headRepository.toLowerCase());
}

function sameHead(data: StoredFollow, value: PullRequestObservation): boolean {
  return data.status.head === value.head && data.baseBranch === value.baseBranch;
}

function timedOut(): GitError {
  return new GitError("timeout", "The pull request read was cancelled or timed out.");
}

function unavailable(): RuntimeRequestError {
  return new RuntimeRequestError("Could not verify this pull request. Confirm GitHub CLI access and try again.", USER_CORRECTABLE_REQUEST);
}

function busy(): RuntimeRequestError {
  return new RuntimeRequestError("Other pull requests are being checked. Try again shortly.", USER_CORRECTABLE_REQUEST);
}

function expired({ signal, deadlineAt }: ReadOptions): boolean {
  return signal.aborted || Date.now() >= deadlineAt;
}

export class PullRequestFollows {
  private timer?: ReturnType<typeof setTimeout>;
  private readonly flights = new Map<string, Flight>();
  private readonly reportedCleanup = new WeakSet<RestrictedCliError>();
  private verifying = 0;
  private started = false;
  private sweeping = false;
  private retryAfter = 0;
  private hostFailures = 0;

  constructor(private readonly options: Dependencies) {
    options.signal.addEventListener("abort", () => {
      clearTimeout(this.timer);
      for (const flight of this.flights.values()) flight.controller.abort();
    }, { once: true });
  }

  get lifetime(): AbortSignal {
    return this.options.signal;
  }

  private available(): boolean {
    return !this.lifetime.aborted && (this.options.databaseAvailable?.() ?? true);
  }

  start(): void {
    if (this.started || this.lifetime.aborted) return;
    this.started = true;
    this.scheduleNext(0);
  }

  reschedule(): void {
    if (this.lifetime.aborted) return;
    for (const flight of this.flights.values()) this.cancelUnused(flight);
    this.scheduleNext(MIN_SWEEP_DELAY_MS);
  }

  private scheduleNext(minDelay: number): void {
    if (!this.started || this.sweeping || this.lifetime.aborted) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    let delay = RETRY_DELAY_MS;
    try {
      if (this.available()) {
        const due = this.options.repository.nextDue();
        if (due === null || !Number.isFinite(due)) return;
        delay = Math.max(minDelay, Math.max(due, this.retryAfter) - Date.now());
      }
    } catch {
      delay = RETRY_DELAY_MS;
    }
    if (delay <= 0) {
      void this.sweep();
      return;
    }
    this.timer = setTimeout(() => this.scheduleNext(0), Math.min(delay, MAX_BACKOFF_MS));
    this.timer.unref?.();
  }

  private async sweep(): Promise<void> {
    this.sweeping = true;
    let delay = RETRY_DELAY_MS;
    try {
      await this.options.track(async () => {
        if (!this.available() || Date.now() < this.retryAfter) return;
        const due = this.options.repository.due(Date.now(), MAX_PARALLEL_READS);
        const results = await Promise.allSettled(due.map(async (identity) => await this.read(identity)));
        if (results.some((result) => result.status === "fulfilled")) delay = MIN_SWEEP_DELAY_MS;
      });
    } catch {
      delay = RETRY_DELAY_MS;
    } finally {
      this.sweeping = false;
      this.scheduleNext(delay);
    }
  }

  unlink({ conversationId, linkId }: Subscription): boolean {
    if (!this.options.repository.unlink(conversationId, linkId)) return false;
    this.reschedule();
    return true;
  }

  private throttle(problem: PullRequestObservation["problem"]): void {
    if (problem !== "rate-limited" && problem !== "signed-out") return;
    const now = Date.now();
    if (this.retryAfter > now) return;
    this.hostFailures = Math.min(8, this.hostFailures + 1);
    this.retryAfter = now + Math.min(FOLLOW_INTERVAL_MS * 2 ** this.hostFailures, MAX_BACKOFF_MS);
  }

  cliFailure(error: RestrictedCliError): Error {
    if (error.code === "cleanup") {
      if (!this.reportedCleanup.has(error)) {
        this.reportedCleanup.add(error);
        this.options.cleanupFailed?.();
      }
      return error;
    }
    if (error.code === "timeout") return timedOut();
    this.throttle(followFailure(error));
    return unavailable();
  }

  private interest(flight: Flight) {
    let linking = false;
    let updating = false;
    let deadlineAt = 0;
    if (this.available() && !flight.controller.signal.aborted) {
      const current = ({ conversationId, linkId }: Subscription): boolean => {
        try {
          const link = this.options.repository.get(conversationId);
          return link?.linkId === linkId && link.view.state === "open";
        } catch {
          return false;
        }
      };
      updating = flight.background && flight.links.some(current);
      if (updating) deadlineAt = flight.timeoutAt;
      for (const consumer of flight.consumers) {
        if (expired(consumer)) continue;
        if (consumer.action === "follow") linking = true;
        else if (current(consumer.subscription)) updating = true;
        else continue;
        deadlineAt = Math.max(deadlineAt, consumer.deadlineAt);
      }
    }
    return { linking, updating, deadlineAt: Math.min(deadlineAt, flight.timeoutAt) };
  }

  private cancelUnused(flight: Flight): void {
    const { linking, updating } = this.interest(flight);
    if (!linking && !updating) flight.controller.abort();
  }

  private atCapacity(): boolean {
    return this.verifying + this.flights.size >= MAX_PARALLEL_READS;
  }

  async verifyLink<T>(
    options: ReadOptions,
    verify: (read: (identity: PullRequestIdentity) => Promise<PullRequestObservation>) => Promise<T>,
  ): Promise<T> {
    if (this.lifetime.aborted || expired(options)) throw timedOut();
    if (!this.available()) throw unavailable();
    if (this.atCapacity()) throw busy();
    this.verifying++;
    let reserved = true;
    const release = (): void => {
      if (!reserved) return;
      reserved = false;
      this.verifying--;
    };
    try {
      return await verify((target) => {
        release();
        return this.read(target, { ...options, action: "follow" });
      });
    } finally {
      release();
    }
  }

  read(identity: PullRequestIdentity, consumer?: Consumer): Promise<PullRequestObservation> {
    if (this.lifetime.aborted || consumer && expired(consumer)) return Promise.reject(timedOut());
    if (!this.available()) return Promise.reject(unavailable());
    const id = key(identity);
    const existing = this.flights.get(id);
    if (existing && !existing.controller.signal.aborted && Date.now() < existing.timeoutAt) {
      if (consumer?.action === "refresh" && !existing.links.some(({ linkId }) => linkId === consumer.subscription.linkId)) {
        return Promise.reject(new RuntimeRequestError("The pull request was relinked. Refresh again shortly.", USER_CORRECTABLE_REQUEST));
      }
      return this.join(existing, consumer);
    }
    if (existing || this.atCapacity()) return Promise.reject(busy());
    const flight: Flight = {
      controller: new AbortController(), timeoutAt: Date.now() + READ_TIMEOUT_MS,
      consumers: new Set(), background: false,
      links: this.options.repository.subscribers(identity),
      result: Promise.resolve().then(() => this.poll(identity, flight)).finally(() => {
        this.flights.delete(id);
        flight.controller.abort();
      }),
    };
    this.flights.set(id, flight);
    return this.join(flight, consumer);
  }

  private join(flight: Flight, consumer?: Consumer): Promise<PullRequestObservation> {
    if (!consumer) {
      flight.background = true;
      return flight.result;
    }
    flight.consumers.add(consumer);
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const release = (): void => {
        clearTimeout(timer);
        consumer.signal.removeEventListener("abort", cancel);
        flight.consumers.delete(consumer);
      };
      const cancel = (): void => {
        release();
        this.cancelUnused(flight);
        if (!flight.controller.signal.aborted) reject(timedOut());
      };
      consumer.signal.addEventListener("abort", cancel, { once: true });
      if (consumer.deadlineAt < flight.timeoutAt) {
        timer = setTimeout(cancel, Math.max(1, consumer.deadlineAt - Date.now()));
        timer.unref?.();
      }
      void flight.result.then((value) => {
        release();
        if (expired(consumer)) reject(timedOut());
        else resolve(value);
      }, (error: unknown) => {
        release();
        reject(error);
      });
    });
  }

  private async poll(identity: PullRequestIdentity, flight: Flight): Promise<PullRequestObservation> {
    const { repository, publish, cwd, read = readFollowedPullRequest } = this.options;
    const { links, controller, timeoutAt } = flight;
    const retryAfter = this.retryAfter;
    const timeout = new AbortController();
    const signal = AbortSignal.any([controller.signal, timeout.signal]);
    const interest = () => this.interest(flight);
    const active = (): boolean => !signal.aborted && Date.now() < interest().deadlineAt;
    const update = (
      reduce: (current: StoredFollow, now: number) => StoredFollow | null,
      targets = links,
    ): string[] => {
      if (!targets.length || !interest().updating) return [];
      const now = Date.now();
      const changed = repository.update(targets, now, (current) => reduce(current, now));
      for (const id of changed) publish(id);
      return changed;
    };
    let lastHead: PullRequestObservation | undefined;
    let invalidated = new Set<string>();
    const onHead = (first: PullRequestObservation): void => {
      const { linking, updating, deadlineAt } = interest();
      if (signal.aborted || Date.now() >= deadlineAt) throw timedOut();
      if (!updating) return;
      if (!linking && !links.some((link) => matches(link.data, first))) throw unavailable();
      if (lastHead?.head === first.head && lastHead.baseBranch === first.baseBranch) return;
      if (!lastHead && links.every(({ data }) => sameHead(data, first))) return;
      lastHead = first;
      invalidated = new Set(update((current, now) => {
        if (!matches(current, first) || sameHead(current, first)) return null;
        return observeFollow(current, {
          ...first, required: null, review: "unknown", unresolved: null, conflict: null, problem: "head-changed",
        }, now);
      }));
    };
    if (!active()) throw timedOut();
    const timer = setTimeout(() => timeout.abort(), Math.max(1, timeoutAt - Date.now()));
    timer.unref?.();
    let observation: PullRequestObservation;
    try {
      observation = await read(identity, {
        cwd, signal, active, onHead,
        get deadlineAt() { return interest().deadlineAt; },
      });
      if (!active()) throw timedOut();
    } catch (error) {
      if (error instanceof RestrictedCliError && error.code === "cleanup") throw this.cliFailure(error);
      const { linking, updating } = interest();
      if (linking || updating) {
        const problem = followFailure(error);
        this.throttle(problem);
        update((current) => failedFollow(current, problem));
      }
      if (signal.aborted || Date.now() >= timeoutAt
        || (error instanceof RestrictedCliError || error instanceof GitError) && error.code === "timeout") throw timedOut();
      throw unavailable();
    } finally {
      clearTimeout(timer);
    }
    const { problem } = observation;
    if (problem === "unavailable" || problem === "rate-limited" || problem === "signed-out") {
      this.throttle(problem);
      update((current) => failedFollow(current, problem));
      throw unavailable();
    }
    if (this.retryAfter === retryAfter && (!problem || problem === "incomplete")) {
      this.retryAfter = 0;
      this.hostFailures = 0;
    }
    const targets = problem === "head-changed" && lastHead?.head === observation.head
      && lastHead.baseBranch === observation.baseBranch
      ? links.filter(({ conversationId }) => !invalidated.has(conversationId))
      : links;
    update((current, now) => matches(current, observation)
      ? observeFollow(current, observation, now)
      : failedFollow(current, "unavailable"), targets);
    return observation;
  }
}
