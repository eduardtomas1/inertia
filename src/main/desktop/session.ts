import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { app, globalShortcut, powerMonitor, systemPreferences, utilityProcess, type UtilityProcess } from "electron";
import { desktopSessionEnded, type DesktopAction, type DesktopResult, type DesktopStart } from "../../node/desktop-protocol.js";
import { captureFolder, snapshotWorkerEnvironment } from "../snapshot-service.js";
import { DesktopPanel } from "./panel.js";
import { desktopWorkerEvent, type DesktopWorkerCommand } from "./worker-protocol.js";

const stopKey = "Control+Shift+U";
type Failure = Extract<DesktopResult, { ok: false }>["code"];

interface Pending {
  action: DesktopAction;
  resolve(result: DesktopResult): void;
}

export class DesktopSession {
  private child?: UtilityProcess;
  private panel?: DesktopPanel;
  private pending?: Pending;
  private grant?: DesktopStart;
  private offer?: string;
  private phase: "starting" | "ready" | "choose" | "sharing" | "confirm" | "accepted" = "starting";
  private displayed: Promise<void> = Promise.resolve();
  private registered = false;
  private closed = false;
  private exit?: Promise<boolean>;
  private heartbeat?: NodeJS.Timeout;
  private deadline?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;

  constructor(private readonly end: () => void) {}

  perform(action: DesktopAction): Promise<DesktopResult> {
    if (this.closed) return Promise.resolve({ ok: false, code: "stopped" });
    if (this.pending) return Promise.resolve({ ok: false, code: "busy" });
    return new Promise((resolve) => {
      this.pending = { action, resolve };
      try {
        if (action.kind === "start") this.start(action);
        else if (this.phase !== "sharing" && this.phase !== "ready") this.finish("stopped");
        else {
          if (action.kind === "observe" && action.viewOnly && this.grant) this.grant.control = false;
          this.timeout(12_000);
          this.send({ kind: "perform", action });
        }
      } catch { this.finish("unavailable"); }
    });
  }

  private send(message: DesktopWorkerCommand | "heartbeat"): void {
    if (this.closed) return;
    if (process.platform === "win32" && this.grant?.fullAccess && this.grant.control && message !== "heartbeat") {
      const step = message.kind === "init" ? message.grant.initial : message.kind === "perform" ? message.action : null;
      const pid = this.child?.pid;
      if (step?.kind === "observe" && step.pid && pid) {
        void import("./windows.js").then(({ allowWorkerActivation }) => {
          if (this.closed || this.child?.pid !== pid) return;
          allowWorkerActivation(pid);
          this.child.postMessage(message);
        }).catch(() => this.finish("unavailable"));
        return;
      }
    }
    try { this.child!.postMessage(message); } catch { this.finish("unavailable"); }
  }

  private timeout(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.finish("expired"), ms);
  }

  private readonly stop = (): void => this.finish("stopped");

  private start(grant: DesktopStart): void {
    if (this.child || (process.platform !== "darwin" && process.platform !== "win32")) return this.finish("unavailable");
    if (process.platform === "darwin" && (!systemPreferences.isTrustedAccessibilityClient(false)
      || (grant.images && systemPreferences.getMediaAccessStatus("screen") !== "granted"))) return this.finish("unavailable");
    this.registered = globalShortcut.register(stopKey, this.stop);
    if (!this.registered) return this.finish("shortcut");
    powerMonitor.on("lock-screen", this.stop);
    powerMonitor.on("suspend", this.stop);
    this.grant = grant;
    this.panel = new DesktopPanel(grant, (token) => {
      if (grant.fullAccess || !this.pending || this.offer !== token) return;
      this.offer = undefined;
      this.phase = "accepted";
      this.send({ kind: "accept", token });
    }, this.stop);
    this.timeout(grant.fullAccess ? 12_000 : 120_000);
    const cwd = app.getPath("userData");
    const child = utilityProcess.fork(fileURLToPath(new URL("./desktop-worker.js", import.meta.url)), [], {
      cwd, env: snapshotWorkerEnvironment(process.env), stdio: "ignore", serviceName: "Inertia computer use",
    });
    this.child = child;
    let folder: string | undefined;
    this.exit = new Promise((resolve) => {
      child.once("exit", () => {
        this.child = undefined;
        if (folder) void rm(folder, { recursive: true, force: true }).catch(() => undefined);
        resolve(true);
        this.finish("unavailable");
      });
    });
    child.on("message", (value: unknown) => this.receive(value));
    child.once("spawn", () => {
      if (this.closed) { child.kill(); return; }
      try {
        if (process.platform === "darwin" && grant.images) folder = captureFolder();
        this.send({ kind: "init", directory: folder ?? cwd, grant, inertiaPid: process.pid });
      } catch { this.finish("unavailable"); }
    });
    this.heartbeat = setInterval(() => this.send("heartbeat"), 1000);
  }

  private receive(value: unknown): void {
    if (this.closed) return;
    const parsed = desktopWorkerEvent.safeParse(value);
    if (!parsed.success) return this.finish("unavailable");
    const event = parsed.data;
    if (event.kind === "ended") return this.finish("changed");
    const pending = this.pending;
    const grant = this.grant;
    if (!pending || !grant) return this.finish("unavailable");
    if (event.kind === "result") {
      const step = pending.action.kind === "start" ? pending.action.initial : pending.action;
      if (this.phase !== "sharing" && this.phase !== "ready") return this.finish("unavailable");
      if (event.result.ok) {
        if (this.phase === "ready" && step.kind !== "windows") return this.finish("unavailable");
        if (event.result.image && (!grant.images || this.phase !== "sharing")) return this.finish("unavailable");
      }
      void this.displayed.then(() => {
        if (this.closed || this.pending !== pending) return;
        clearTimeout(this.timer);
        this.pending = undefined;
        pending.resolve(event.result);
        if (desktopSessionEnded(event.result)) this.stop();
      });
      return;
    }
    if (event.kind === "ready") {
      if (!grant.fullAccess || this.phase !== "starting") return this.finish("unavailable");
      this.deadline = setTimeout(() => this.finish("expired"), 300_000);
    } else if (event.kind === "choose") {
      if (grant.fullAccess || this.phase === "sharing" || pending.action.kind !== "start") return this.finish("unavailable");
    } else if (event.kind === "sharing") {
      if (this.phase !== "sharing" && this.phase !== (grant.fullAccess ? "ready" : "accepted")) return this.finish("unavailable");
      this.deadline ??= setTimeout(() => this.finish("expired"), 300_000);
      this.timeout(12_000);
    } else {
      if (grant.fullAccess || !grant.control || this.phase !== "sharing" || !this.mutating()) return this.finish("unavailable");
      this.timeout(45_000);
    }
    this.phase = event.kind;
    this.offer = event.token ?? undefined;
    this.displayed = this.panel!.show(event).catch(() => this.finish("unavailable"));
  }

  private mutating(): boolean {
    const kind = this.pending?.action.kind;
    return !!kind && kind !== "start" && kind !== "observe" && kind !== "windows";
  }

  private finish(code: Failure): void {
    if (this.closed) return;
    this.release(code);
    this.end();
  }

  private release(code: Failure): void {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.deadline);
    clearInterval(this.heartbeat);
    this.pending?.resolve({ ok: false, code: this.mutating() && !this.offer ? "uncertain" : code });
    this.pending = undefined;
    this.child?.kill();
    this.panel?.close();
    if (this.registered) globalShortcut.unregister(stopKey);
    powerMonitor.removeListener("lock-screen", this.stop);
    powerMonitor.removeListener("suspend", this.stop);
  }

  close(): Promise<boolean> {
    if (!this.closed) this.release("stopped");
    return this.exit ?? Promise.resolve(true);
  }
}
