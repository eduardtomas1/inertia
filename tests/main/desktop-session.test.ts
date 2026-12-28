import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopStart } from "../../src/node/desktop-protocol";

const native = vi.hoisted(() => ({
  fork: vi.fn(), register: vi.fn(() => true), unregister: vi.fn(), trusted: vi.fn(() => true),
  activate: vi.fn(),
  screen: vi.fn(() => "denied"), show: vi.fn(async () => undefined), close: vi.fn(),
  accept: (_token: string) => {}, stop: () => {},
}));
vi.mock("../../src/main/desktop/windows", () => ({ allowWorkerActivation: native.activate }));
vi.mock("electron", async () => ({
  app: { getPath: () => process.cwd() },
  utilityProcess: { fork: native.fork },
  globalShortcut: { register: native.register, unregister: native.unregister },
  powerMonitor: new (await import("node:events")).EventEmitter(),
  screen: Object.assign(new (await import("node:events")).EventEmitter(), {
    getPrimaryDisplay: () => ({ id: 8 }),
    getAllDisplays: () => [
      { id: 4, bounds: { x: -300, y: 0, width: 300, height: 200 } },
      { id: 8, bounds: { x: 0, y: 0, width: 800, height: 600 } },
    ],
    dipToScreenRect: (_window: null, rect: { width: number; height: number }) => ({ ...rect, width: rect.width * 2, height: rect.height * 2 }),
  }),
  systemPreferences: { getMediaAccessStatus: native.screen, isTrustedAccessibilityClient: native.trusted },
}));
vi.mock("../../src/main/desktop/panel", () => ({
  DesktopPanel: class {
    constructor(_grant: DesktopStart, accept: typeof native.accept, stop: typeof native.stop) {
      native.accept = accept;
      native.stop = stop;
    }
    show = native.show;
    close = native.close;
  },
}));
import { powerMonitor, screen } from "electron";
import { DesktopSession } from "../../src/main/desktop/session";

class Worker extends EventEmitter {
  pid = 73;
  postMessage = vi.fn();
  kill = vi.fn(() => { this.emit("exit", 1); return true; });
  send(event: unknown) { this.emit("message", event); }
}

const grant: DesktopStart = { kind: "start", scope: "window", provider: "pi", control: true, images: false, fullAccess: false, initial: { kind: "observe" } };
const sharing = { kind: "sharing", token: null, app: "Workshop", title: "Test" };
const choose = { ...sharing, kind: "choose", token: randomUUID() };
const result = { kind: "result", result: { ok: true, text: "{}" } };
const ended = vi.fn();
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
let session: DesktopSession;
let child: Worker;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(process, "platform", { value: "win32" });
  child = new Worker();
  native.fork.mockReturnValue(child);
  session = new DesktopSession(ended);
});

afterEach(async () => {
  child.emit("exit", 0);
  await session.close();
  Object.defineProperty(process, "platform", platform);
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function supervised() {
  const request = session.perform(grant);
  child.emit("spawn");
  child.send(choose);
  native.accept(choose.token);
  child.send(sharing);
  child.send(result);
  expect(await request).toEqual(result.result);
}

describe("desktop utility process", () => {
  it.each([true, false])("allows a native gesture to release held inputs and bounds shutdown (exit=%s)", async (exited) => {
    const start = session.perform({ ...grant, scope: "desktop", fullAccess: true });
    child.emit("spawn");
    child.send({ ...sharing, kind: "ready" });
    child.send(sharing);
    child.send(result);
    await start;
    const drag = session.perform({ kind: "drag", start: { x: 2, y: 3 }, end: { x: 80, y: 60 }, observationId: randomUUID() });
    native.stop();
    expect(await drag).toEqual({ ok: false, code: "uncertain" });
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "stop" });
    expect(child.kill).not.toHaveBeenCalled();
    if (exited) child.emit("exit", 0);
    vi.advanceTimersByTime(1800);
    expect(child.kill).toHaveBeenCalledTimes(exited ? 0 : 1);
    expect(await session.close()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses native display coordinates with the primary first and stops on a layout change", async () => {
    const pending = session.perform({ ...grant, scope: "desktop" });
    child.emit("spawn");
    expect(child.postMessage.mock.calls[0]?.[0]).toMatchObject({
      displays: [{ x: 0, y: 0, width: 1600, height: 1200 }, { x: -300, y: 0, width: 600, height: 400 }],
    });
    child.send({ ...sharing, kind: "ready" });
    child.send(sharing);
    child.send(result);
    expect(await pending).toEqual(result.result);
    const click = session.perform({ kind: "click", point: { x: 77, y: 19 }, observationId: randomUUID() });
    const token = randomUUID();
    child.send({ ...sharing, kind: "confirm", token, label: "Click" });
    native.accept(token);
    expect(child.postMessage).not.toHaveBeenLastCalledWith({ kind: "accept", token });
    await vi.advanceTimersByTimeAsync(0);
    expect(child.postMessage).toHaveBeenLastCalledWith({ kind: "accept", token });
    child.send(result);
    expect(await click).toEqual(result.result);
    screen.emit("display-metrics-changed", {}, {}, ["workArea"]);
    expect(ended).not.toHaveBeenCalled();
    screen.emit("display-removed");
    expect(ended).toHaveBeenCalledOnce();
    expect(screen.listenerCount("display-metrics-changed")).toBe(0);
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it("fails closed without a stop shortcut or required OS access", async () => {
    native.register.mockReturnValueOnce(false);
    expect(await session.perform(grant)).toEqual({ ok: false, code: "shortcut" });
    expect(native.unregister).not.toHaveBeenCalled();
    for (const os of ["darwin", "linux"]) {
      Object.defineProperty(process, "platform", { value: os });
      const instance = new DesktopSession(ended);
      expect(await instance.perform({ ...grant, images: true })).toEqual({ ok: false, code: "unavailable" });
    }
    expect(native.fork).not.toHaveBeenCalled();
  });

  it("allows macOS accessibility-only sharing without reading or requesting screen permission", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    await supervised();
    expect(native.trusted).toHaveBeenCalledWith(false);
    expect(native.screen).not.toHaveBeenCalled();
  });

  it("refuses even a text-only grant on macOS without Accessibility", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    native.trusted.mockReturnValueOnce(false);
    expect(await session.perform(grant)).toEqual({ ok: false, code: "unavailable" });
    expect(native.fork).not.toHaveBeenCalled();
  });

  it("requires a fresh local token and rejects premature window data", async () => {
    const pending = session.perform(grant);
    child.emit("spawn");
    child.send(choose);
    child.send({ ...choose, token: randomUUID() });
    native.accept(choose.token);
    expect(child.postMessage).toHaveBeenCalledOnce();
    child.send(sharing);
    child.send(result);
    expect(await pending).toEqual({ ok: false, code: "unavailable" });
    expect(child.kill).toHaveBeenCalledOnce();
  });

  it("rejects malformed or oversized panel labels before rendering", async () => {
    const pending = session.perform(grant);
    child.send({ ...choose, title: "x".repeat(201) });
    expect(await pending).toEqual({ ok: false, code: "unavailable" });
    expect(native.show).not.toHaveBeenCalled();
  });

  it("blocks approval replay and immediate takeover interrupts a pending confirmation", async () => {
    await supervised();
    native.accept(choose.token);
    expect(child.postMessage).toHaveBeenCalledTimes(2);
    const pending = session.perform({ kind: "click", ref: "e3", observationId: randomUUID() });
    const token = randomUUID();
    child.send({ ...sharing, kind: "confirm", token, label: "Submit" });
    native.stop();
    native.accept(token);
    expect(await pending).toEqual({ ok: false, code: "stopped" });
    expect(child.postMessage).toHaveBeenCalledTimes(3);
    expect(native.unregister).toHaveBeenCalledWith("Control+Shift+U");
    expect(native.close).toHaveBeenCalledOnce();
    expect(ended).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["suspend", "lock-screen"] as const)("releases the worker on %s and removes listeners", async (event) => {
    await supervised();
    powerMonitor.emit(event);
    expect(ended).toHaveBeenCalledOnce();
    expect(powerMonitor.listenerCount("suspend")).toBe(0);
    expect(powerMonitor.listenerCount("lock-screen")).toBe(0);
    expect(await session.perform({ kind: "observe" })).toEqual({ ok: false, code: "stopped" });
  });

  it("refuses an image on a text-only grant", async () => {
    await supervised();
    const pending = session.perform({ kind: "observe" });
    const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    child.send({ kind: "result", result: { ...result.result, image } });
    expect(await pending).toEqual({ ok: false, code: "unavailable" });
    expect(ended).toHaveBeenCalledOnce();
  });

  it("stops on a native crash after input", async () => {
    await supervised();
    const pending = session.perform({ kind: "type", observationId: randomUUID(), ref: "e1", text: "Ada" });
    child.emit("exit", 1);
    expect(await pending).toEqual({ ok: false, code: "uncertain" });
    expect(ended).toHaveBeenCalledOnce();
    expect(await session.close()).toBe(true);
  });

  it("can discover windows with Full Access, then stops idle sharing after five minutes", async () => {
    const pending = session.perform({ ...grant, fullAccess: true, initial: { kind: "windows" } });
    child.emit("spawn");
    child.send({ ...sharing, kind: "ready" });
    child.send(result);
    expect(await pending).toEqual(result.result);
    expect(native.activate).not.toHaveBeenCalled();
    const observation = session.perform({ kind: "observe", pid: 82 });
    await vi.waitFor(() => expect(native.activate).toHaveBeenCalledWith(child.pid));
    expect(child.postMessage).toHaveBeenCalledWith({ kind: "perform", action: { kind: "observe", pid: 82 } });
    child.send(sharing);
    child.send(result);
    expect(await observation).toEqual(result.result);
    vi.advanceTimersByTime(300_001);
    expect(ended).toHaveBeenCalledOnce();
    expect(child.kill).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("only lets the worker request foreground activation with Full Access control", async () => {
    const pending = session.perform({ ...grant, fullAccess: true, control: false, initial: { kind: "observe", pid: 82 } });
    child.emit("spawn");
    child.send({ ...sharing, kind: "ready" });
    child.send({ kind: "result", result: { ok: false, code: "window" } });
    expect(await pending).toEqual({ ok: false, code: "window" });
    expect(native.activate).not.toHaveBeenCalled();
  });

  it("ignores an activation handoff if sharing ends during initialization", async () => {
    const pending = session.perform({ ...grant, fullAccess: true, initial: { kind: "observe", pid: 82 } });
    child.emit("spawn");
    await session.close();
    expect(await pending).toEqual({ ok: false, code: "stopped" });
    await vi.dynamicImportSettled();
    expect(native.activate).not.toHaveBeenCalled();
    expect(child.postMessage).not.toHaveBeenCalled();
  });

  it("bounds hung operations and confirms shutdown only when the child exits", async () => {
    await supervised();
    child.kill.mockReturnValue(false);
    const pending = session.perform({ kind: "keypress", key: "Space", observationId: randomUUID() });
    vi.advanceTimersByTime(25_001);
    expect(await pending).toEqual({ ok: false, code: "uncertain" });
    const confirmed = vi.fn();
    const closing = session.close().then(confirmed);
    vi.advanceTimersByTime(3_001);
    await Promise.resolve();
    expect(confirmed).not.toHaveBeenCalled();
    child.emit("exit", 1);
    await closing;
    expect(confirmed).toHaveBeenCalledWith(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
