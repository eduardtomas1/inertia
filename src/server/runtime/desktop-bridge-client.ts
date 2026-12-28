import { randomUUID } from "node:crypto";
import {
  sameDesktopOwner, type DesktopAction, type DesktopBridge, type DesktopEnd, type DesktopEvent,
  type DesktopOwner, type DesktopReply, type DesktopResult,
} from "../../node/desktop-protocol";

interface Pending {
  owner: DesktopOwner;
  requestId: string;
  input: boolean;
  settle(result: DesktopResult): void;
}

export class DesktopBridgeClient implements DesktopBridge {
  private pending?: Pending;
  private notify?: DesktopEnd;
  private closed = false;

  constructor(private readonly post: (event: DesktopEvent) => void) {}

  onEnded(notify: DesktopEnd): void {
    this.notify = notify;
  }

  perform(owner: DesktopOwner, action: DesktopAction, signal: AbortSignal): Promise<DesktopResult> {
    if (this.closed || signal.aborted) return Promise.resolve({ ok: false, code: "stopped" });
    if (this.pending) return Promise.resolve({ ok: false, code: "busy" });
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const cancel = (): void => this.close(owner);
      const input = action.kind !== "start" && action.kind !== "observe" && action.kind !== "windows";
      const timeout = setTimeout(cancel, action.kind === "start" ? 160_000 : input ? 150_000 : 60_000);
      timeout.unref();
      const settle = (result: DesktopResult): void => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
        this.pending = undefined;
        resolve(result);
      };
      this.pending = { owner, requestId, input, settle };
      signal.addEventListener("abort", cancel, { once: true });
      try { this.post({ type: "runtime.desktop-request", requestId, owner, action }); }
      catch { settle({ ok: false, code: "unavailable" }); }
    });
  }

  handle(reply: DesktopReply): void {
    if (reply.type === "runtime.desktop-ended") {
      this.notify?.(reply.owner, reply.code);
      return;
    }
    if (this.pending?.requestId === reply.requestId) this.pending.settle(reply.result);
  }

  close(owner: DesktopOwner): void {
    if (this.pending && sameDesktopOwner(this.pending.owner, owner)) {
      this.pending.settle({ ok: false, code: this.pending.input ? "uncertain" : "stopped" });
    }
    try { this.post({ type: "runtime.desktop-close", owner }); }
    catch { return; }
  }

  shutdown(): void {
    this.closed = true;
    if (this.pending) this.close(this.pending.owner);
  }
}
