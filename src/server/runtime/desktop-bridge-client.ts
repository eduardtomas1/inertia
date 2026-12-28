import { randomUUID } from "node:crypto";
import {
  sameDesktopOwner, type DesktopAction, type DesktopBridge, type DesktopEvent,
  type DesktopOwner, type DesktopReply, type DesktopResult,
} from "../../node/desktop-protocol";

interface Pending {
  owner: DesktopOwner;
  requestId: string;
  settle(result: DesktopResult): void;
}

export class DesktopBridgeClient implements DesktopBridge {
  private pending?: Pending;

  constructor(private readonly post: (event: DesktopEvent) => void) {}

  perform(owner: DesktopOwner, action: DesktopAction, signal: AbortSignal): Promise<DesktopResult> {
    if (signal.aborted) return Promise.resolve({ ok: false, code: "stopped" });
    if (this.pending) return Promise.resolve({ ok: false, code: "busy" });
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const cancel = (): void => this.close(owner);
      const timeout = setTimeout(cancel, action.kind === "start" ? 135_000 : 75_000);
      const settle = (result: DesktopResult): void => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
        this.pending = undefined;
        resolve(result);
      };
      this.pending = { owner, requestId, settle };
      signal.addEventListener("abort", cancel, { once: true });
      try { this.post({ type: "runtime.desktop-request", requestId, owner, action }); }
      catch { settle({ ok: false, code: "unavailable" }); }
    });
  }

  handle(reply: DesktopReply): void {
    if (this.pending?.requestId === reply.requestId) this.pending.settle(reply.result);
  }

  close(owner: DesktopOwner): void {
    if (this.pending && sameDesktopOwner(this.pending.owner, owner)) {
      this.pending.settle({ ok: false, code: "uncertain" });
    }
    try { this.post({ type: "runtime.desktop-close", owner }); }
    catch { return; }
  }
}
