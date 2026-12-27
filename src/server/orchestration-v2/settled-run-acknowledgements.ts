import type { OrchestrationEventStore } from "./event-store";

const MAX_SETTLED_RUNS = 64;

interface SettledAcknowledgement {
  readonly threadId: string;
  readonly headEventId: string;
}

export class SettledRunAcknowledgements {
  private readonly settled = new Map<string, SettledAcknowledgement>();

  constructor(private readonly events: OrchestrationEventStore) {}

  acknowledge(runId: string, acknowledge: () => void): void {
    const settled = this.settled.get(runId);
    if (settled && this.events.headEventId(settled.threadId) === settled.headEventId) return;
    this.settled.delete(runId);
    const threadId = this.events.projection("run", runId)?.threadId;
    const before = threadId === undefined ? null : this.events.headEventId(threadId);
    acknowledge();
    if (threadId === undefined || before === null || this.events.headEventId(threadId) !== before) return;
    if (this.settled.size >= MAX_SETTLED_RUNS) {
      for (const oldest of this.settled.keys()) {
        this.settled.delete(oldest);
        break;
      }
    }
    this.settled.set(runId, { threadId, headEventId: before });
  }
}
