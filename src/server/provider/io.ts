export { CappedTextBuffer as CappedProviderBuffer } from "../capped-text-buffer";

const PROVIDER_EVENT_BUDGET_WINDOW_MS = 60_000;
export const PROVIDER_RUN_BUDGET_BURSTS = 16;

interface ProviderRunEventBudgetOptions {
  /** Event-rate capacity replenishes over this window. */
  windowMs?: number;
  now?: () => number;
  /** Cumulative run limits default to sixteen complete burst allowances. */
  maxRunEvents?: number;
  maxRunBytes?: number;
}

export class ProviderRunEventBudget {
  private availableEvents: number;
  private availableBytes: number;
  private eventCount = 0;
  private totalBytes = 0;
  private lastRefillAt: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly maxRunEvents: number;
  private readonly maxRunBytes: number;

  constructor(
    private readonly providerLabel: string,
    private readonly maxEventBytes: number,
    private readonly maxEvents: number,
    private readonly maxTotalBytes: number,
    options: ProviderRunEventBudgetOptions = {},
  ) {
    this.windowMs = options.windowMs ?? PROVIDER_EVENT_BUDGET_WINDOW_MS;
    this.now = options.now ?? (() => performance.now());
    this.maxRunEvents = options.maxRunEvents
      ?? maxEvents * PROVIDER_RUN_BUDGET_BURSTS;
    this.maxRunBytes = options.maxRunBytes
      ?? maxTotalBytes * PROVIDER_RUN_BUDGET_BURSTS;
    if (
      !Number.isSafeInteger(maxEventBytes)
      || maxEventBytes < 1
      || !Number.isSafeInteger(maxEvents)
      || maxEvents < 1
      || !Number.isSafeInteger(maxTotalBytes)
      || maxTotalBytes < 1
      || !Number.isSafeInteger(this.windowMs)
      || this.windowMs < 1
      || !Number.isSafeInteger(this.maxRunEvents)
      || this.maxRunEvents < maxEvents
      || !Number.isSafeInteger(this.maxRunBytes)
      || this.maxRunBytes < maxTotalBytes
    ) {
      throw new Error("The provider event budget is invalid.");
    }
    this.availableEvents = maxEvents;
    this.availableBytes = maxTotalBytes;
    this.lastRefillAt = this.now();
  }

  /** Largest serialized UTF-8 size accepted for one event. */
  get eventByteLimit(): number {
    return this.maxEventBytes;
  }

  observe(value: unknown): void {
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(value);
    } catch {
      throw new Error(`${this.providerLabel} sent an unserializable event.`);
    }
    if (serialized === undefined) {
      throw new Error(`${this.providerLabel} sent an unserializable event.`);
    }
    this.observeBytes(Buffer.byteLength(serialized, "utf8"));
  }

  observeBytes(byteLength: number): void {
    if (
      !Number.isSafeInteger(byteLength)
      || byteLength < 0
      || byteLength > this.maxEventBytes
    ) {
      throw new Error(`${this.providerLabel} sent an oversized event.`);
    }
    if (
      this.eventCount >= this.maxRunEvents
      || byteLength > this.maxRunBytes - this.totalBytes
    ) {
      throw new Error(
        `${this.providerLabel} exceeded the bounded event budget for this run.`,
      );
    }
    this.refill();
    if (this.availableEvents < 1 || this.availableBytes < byteLength) {
      throw new Error(
        `${this.providerLabel} exceeded the bounded event rate for this run.`,
      );
    }
    this.eventCount += 1;
    this.totalBytes += byteLength;
    this.availableEvents -= 1;
    this.availableBytes -= byteLength;
  }

  private refill(): void {
    const observedAt = this.now();
    const elapsedMs = observedAt - this.lastRefillAt;
    if (!Number.isFinite(observedAt) || elapsedMs <= 0) return;
    this.lastRefillAt = observedAt;
    const fraction = Math.min(1, elapsedMs / this.windowMs);
    this.availableEvents = Math.min(
      this.maxEvents,
      this.availableEvents + this.maxEvents * fraction,
    );
    this.availableBytes = Math.min(
      this.maxTotalBytes,
      this.availableBytes + this.maxTotalBytes * fraction,
    );
  }
}
