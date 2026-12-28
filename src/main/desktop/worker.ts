import { randomUUID } from "node:crypto";
import type { DesktopAction, DesktopResult, DesktopStart } from "../../node/desktop-protocol.js";
import { stopMacWindowCaptures } from "../snapshot-macos-window.js";
import { DesktopDriver } from "./driver.js";
import { desktopWindows, foregroundTarget, sameView, sameWindow, selectTarget, targetPixels, type DesktopTarget } from "./target.js";
import { activeWindow } from "./windows.js";
import { desktopWorkerCommand } from "./worker-protocol.js";

const parent = process.parentPort!;
let grant: DesktopStart;
let directory: string;
let inertiaPid: number;
let candidate: DesktopTarget | null = null;
let driver: DesktopDriver | undefined;
let token: string | null = null;
let confirmAction: (() => void) | null = null;
let lastHeartbeat = performance.now();
let stopped = false;
let lookups = 0;

function end(): void {
  if (stopped) return;
  stopped = true;
  driver?.stop();
  try { parent.postMessage({ kind: "ended" }); } catch { process.exit(1); }
  setTimeout(() => process.exit(0), 500);
}

async function current(): Promise<DesktopTarget | null> {
  return foregroundTarget(inertiaPid).catch(() => null);
}

function show(kind: "ready" | "choose" | "sharing" | "confirm", label?: string): void {
  token = candidate && kind !== "sharing" ? randomUUID() : null;
  parent.postMessage({
    kind, token, app: candidate?.app.slice(0, 100) ?? "", title: candidate?.title.slice(0, 200) ?? "",
    ...(label !== undefined ? { label } : {}),
  });
}

async function watch(): Promise<void> {
  if (stopped) return;
  if (driver && candidate) {
    const active = process.platform === "win32"
      ? activeWindow(candidate.pid, candidate.id) !== null
      : await sameWindow(candidate, await current());
    if (!active) return end();
  } else {
    const next = await current();
    const changed = candidate ? !next || !sameView(candidate, next) || !await sameWindow(candidate, next) : next !== null;
    if (!driver && !stopped && changed) {
      candidate = next;
      show("choose");
    }
  }
  if (!stopped) setTimeout(() => { void watch().catch(end); }, driver && process.platform === "win32" ? 100 : 400);
}

function confirm(label: string): Promise<boolean> {
  return new Promise((resolve) => {
    confirmAction = () => { show("sharing"); resolve(true); };
    show("confirm", label);
  });
}

function share(target: DesktopTarget): DesktopDriver {
  candidate = target;
  driver = new DesktopDriver({
    current, pixels: (window) => targetPixels(window, directory), confirm,
    observed(window) {
      const renamed = candidate?.title !== window.title;
      candidate = window;
      if (renamed) show("sharing");
    },
  }, target, grant);
  show("sharing");
  if (grant.fullAccess) void watch().catch(end);
  return driver;
}

async function step(action: Exclude<DesktopAction, DesktopStart>): Promise<DesktopResult> {
  if (action.kind === "observe" && action.viewOnly) {
    grant.control = false;
    if (driver) show("sharing");
  }
  if (driver) {
    if (action.kind === "windows" || (action.kind === "observe" && action.pid)) return { ok: false, code: "pinned" };
    return driver.perform(action);
  }
  if (!grant.fullAccess || ++lookups > 12) return { ok: false, code: "expired" };
  try {
    if (action.kind === "windows") return { ok: true, text: await desktopWindows(inertiaPid, action.pid) };
    if (action.kind !== "observe") return { ok: false, code: "stale" };
    const target = await selectTarget(inertiaPid, grant.control, action);
    if (target && !stopped) return share(target).perform({ kind: "observe" });
  } catch { return { ok: false, code: "window" }; }
  return { ok: false, code: "window" };
}

function perform(action: Exclude<DesktopAction, DesktopStart>): void {
  void step(action).then((result) => {
    if (!stopped) parent.postMessage({ kind: "result", result });
  }).catch(end);
}

process.on("exit", stopMacWindowCaptures);
process.once("SIGTERM", () => process.exit(1));
setInterval(() => { if (performance.now() - lastHeartbeat > 5000) process.exit(1); }, 1000);
parent.on("message", ({ data: message }) => {
  if (stopped) return;
  if (message === "heartbeat") { lastHeartbeat = performance.now(); return; }
  const parsed = desktopWorkerCommand.safeParse(message);
  if (!parsed.success) return end();
  const data = parsed.data;
  if (data.kind === "init" && !grant) {
    grant = data.grant;
    directory = data.directory;
    inertiaPid = data.inertiaPid;
    if (grant.fullAccess) {
      show("ready");
      perform(grant.initial);
    } else {
      show("choose");
      void watch().catch(end);
    }
    return;
  }
  if (data.kind === "accept" && token && data.token === token && candidate) {
    token = null;
    if (confirmAction) {
      const accept = confirmAction;
      confirmAction = null;
      accept();
    } else if (!driver) {
      share(candidate);
      perform({ kind: "observe" });
    }
    return;
  }
  if (data.kind === "perform") perform(data.action);
});
