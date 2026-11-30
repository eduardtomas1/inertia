import { MessageChannel } from "node:worker_threads";

const QUIET_TASKS = 3;
const MAX_TASKS = 256;

export class AcpInboundUpdates<T = unknown> {
  private dispatched = 0;
  private response: T | undefined;

  note(): void {
    this.dispatched += 1;
  }

  async finish<R>(response: T, settle: boolean, complete: (response: T) => R): Promise<R> {
    this.response = response;
    if (settle) await this.settle();
    return complete(response);
  }

  afterCleanClose<R>(error: unknown, healthy: boolean, complete: (response: T) => R): R | undefined {
    return healthy && this.response !== undefined && acpClosedCleanly(error) ? complete(this.response) : undefined;
  }

  async settle(): Promise<void> {
    const { port1, port2 } = new MessageChannel();
    try {
      let seen = this.dispatched;
      let quiet = 0;
      for (let task = 0; task < MAX_TASKS && quiet < QUIET_TASKS; task += 1) {
        await new Promise<void>((resolve) => {
          port1.once("message", () => resolve());
          port2.postMessage(null);
        });
        quiet = this.dispatched === seen ? quiet + 1 : 0;
        seen = this.dispatched;
      }
    } finally {
      port1.close();
      port2.close();
    }
  }
}

export function acpClosedCleanly(error: unknown): boolean {
  return error instanceof Error && error.name === "Error" && error.message === "ACP connection closed";
}
