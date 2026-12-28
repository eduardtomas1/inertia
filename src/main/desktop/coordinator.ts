import {
  sameDesktopOwner, type DesktopAction, type DesktopEndReason, type DesktopEvent, type DesktopOwner, type DesktopReply, type DesktopResult,
} from "../../node/desktop-protocol.js";
import type { RuntimeProcessRecord } from "../runtime-supervisor-types.js";

interface Session {
  perform(action: DesktopAction): Promise<DesktopResult>;
  close(): Promise<boolean>;
}

export type CreateDesktopSession = (end: (code: DesktopEndReason) => void) => Session;

interface Options {
  desktopSession?: CreateDesktopSession;
  accepts(record: RuntimeProcessRecord): boolean;
  post(record: RuntimeProcessRecord, result: DesktopReply): void;
}

interface Active {
  record: RuntimeProcessRecord;
  owner: DesktopOwner;
  session: Session;
  pending: boolean;
  closing?: Promise<boolean>;
}

export class DesktopCoordinator {
  private active?: Active;
  private readonly used = new WeakMap<RuntimeProcessRecord, Set<string>>();

  constructor(private readonly options: Options) {}

  handle(record: RuntimeProcessRecord, event: DesktopEvent): void {
    const { owner } = event;
    const matches = this.active?.record === record && sameDesktopOwner(this.active.owner, owner);
    if (event.type === "runtime.desktop-close") {
      if (matches) this.clear(record);
      return;
    }
    const { action, requestId } = event;
    const reply = (result: DesktopResult): void => {
      if (this.options.accepts(record)) this.options.post(record, { type: "runtime.desktop-result", requestId, result });
    };
    if (!this.options.accepts(record) || !this.options.desktopSession) return reply({ ok: false, code: "unavailable" });
    if (action.kind === "start") {
      if (this.active) return reply({ ok: false, code: "busy" });
      const used = this.used.get(record) ?? new Set<string>();
      if (used.has(owner.sessionId)) return reply({ ok: false, code: "stopped" });
      used.add(owner.sessionId);
      if (used.size > 512) used.delete(used.values().next().value!);
      this.used.set(record, used);
      const session = this.options.desktopSession((code) => {
        if (this.active?.session !== session || this.active.closing) return;
        const idle = !this.active.pending;
        this.clear(record);
        if (idle && this.options.accepts(record)) this.options.post(record, { type: "runtime.desktop-ended", owner, code });
      });
      this.active = { record, owner, session, pending: false };
    } else if (!matches) return reply({ ok: false, code: "stopped" });
    const active = this.active;
    if (!active || active.closing) return reply({ ok: false, code: "stopped" });
    if (active.pending) return reply({ ok: false, code: "busy" });
    active.pending = true;
    void active.session.perform(action).then((result) => {
      active.pending = false;
      reply(result.ok && active.closing ? { ok: false, code: "stopped" } : result);
    }, () => {
      if (this.active === active) this.clear(record);
      reply({ ok: false, code: "uncertain" });
    });
  }

  hasOperations(record: RuntimeProcessRecord | null): boolean {
    return this.active?.record === record;
  }

  clear(record: RuntimeProcessRecord | null): void {
    const active = this.active;
    if (active?.record !== record || active.closing) return;
    active.closing = active.session.close().then((confirmed) => {
      if (confirmed && this.active === active) this.active = undefined;
      return confirmed;
    }, () => false);
  }

  async drain(record: RuntimeProcessRecord | null): Promise<boolean> {
    this.clear(record);
    if (this.active?.record !== record) return true;
    const closing = this.active.closing;
    if (!closing) return false;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 3000);
      void closing.then((confirmed) => { clearTimeout(timer); resolve(confirmed); });
    });
  }

  async shutdown(): Promise<boolean> {
    return this.drain(this.active?.record ?? null);
  }
}
