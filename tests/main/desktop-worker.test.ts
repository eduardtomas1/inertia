import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  current: vi.fn(), select: vi.fn(), list: vi.fn(), active: vi.fn(), stop: vi.fn(), perform: vi.fn(), cleanup: vi.fn(),
}));
vi.mock("../../src/main/snapshot-macos-window", () => ({ stopMacWindowCaptures: native.cleanup }));
vi.mock("../../src/main/desktop/windows", () => ({ activeWindow: native.active }));
vi.mock("../../src/main/desktop/target", () => ({
  foregroundTarget: native.current, selectTarget: native.select, desktopWindows: native.list,
  sameWindow: (a: unknown, b: unknown) => a === b, sameView: (a: unknown, b: unknown) => a === b,
}));
vi.mock("../../src/main/desktop/driver", () => ({
  DesktopDriver: class { perform = native.perform; stop = native.stop; },
}));

const target = { app: "Workshop", title: "Test", pid: 55, id: 8 };
const grant = { kind: "start", images: false, control: true, fullAccess: false, provider: "pi", initial: { kind: "observe" } };
const init = { kind: "init", directory: process.cwd(), inertiaPid: 21, grant };
const parent = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
const lifecycle = new EventEmitter();
const exit = vi.fn();
const send = (data: unknown) => parent.emit("message", { data });
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const last = () => parent.postMessage.mock.calls.at(-1)?.[0];

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  native.active.mockReturnValue(target.id);
  native.current.mockResolvedValue(target);
  native.select.mockResolvedValue(target);
  native.perform.mockResolvedValue({ ok: true, text: "{}" });
  vi.stubGlobal("process", Object.create(process, {
    platform: { value: "win32" }, parentPort: { value: parent }, exit: { value: exit },
    on: { value: lifecycle.on.bind(lifecycle) }, once: { value: lifecycle.once.bind(lifecycle) },
  }));
  await import("../../src/main/desktop/worker");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  parent.removeAllListeners();
  lifecycle.removeAllListeners();
});

describe("desktop worker", () => {
  it("only starts on the latest local selection and releases the pinned window on focus loss", async () => {
    send(init);
    await tick();
    const previous = last();
    expect(previous).toMatchObject({ kind: "choose", title: "Test" });
    native.current.mockResolvedValue({ ...target, title: "New" });
    await tick(400);
    const next = last();
    expect(next.title).toBe("New");
    for (const token of [previous.token, randomUUID()]) send({ kind: "accept", token });
    expect(native.perform).not.toHaveBeenCalled();
    send({ kind: "accept", token: next.token });
    send({ kind: "accept", token: next.token });
    await tick();
    expect(native.perform).toHaveBeenCalledOnce();
    expect(last()).toMatchObject({ kind: "result", result: { ok: true } });
    native.active.mockReturnValue(null);
    await tick(400);
    expect(last()).toEqual({ kind: "ended" });
    expect(native.stop).toHaveBeenCalledOnce();
    send({ kind: "perform", action: { kind: "observe" } });
    expect(native.perform).toHaveBeenCalledOnce();
  });

  it("prevents a Full Access worker from retargeting a shared window", async () => {
    send({ ...init, grant: { ...grant, fullAccess: true, initial: { kind: "observe", pid: 55 } } });
    await tick();
    expect(native.select).toHaveBeenCalledOnce();
    for (const kind of ["windows", "observe"]) {
      send({ kind: "perform", action: { kind, pid: 83 } });
      await tick();
      expect(last().result).toEqual({ ok: false, code: "pinned" });
    }
    expect(native.list).not.toHaveBeenCalled();
    expect(native.select).toHaveBeenCalledOnce();
    expect(native.perform).toHaveBeenCalledOnce();
  });

  it("terminates if the parent stops sending heartbeats and cleans up native captures on exit", async () => {
    await tick(4_000);
    send("heartbeat");
    await tick(4_000);
    expect(exit).not.toHaveBeenCalled();
    await tick(2_000);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    lifecycle.emit("exit");
    expect(native.cleanup).toHaveBeenCalledOnce();
  });

  it("fails closed on a malformed command even when the response channel is lost", () => {
    parent.postMessage.mockImplementationOnce(() => { throw new Error("gone"); });
    send({ ...init, directory: "relative" });
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(native.current).not.toHaveBeenCalled();
  });
});
