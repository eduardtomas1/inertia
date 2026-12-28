import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopCoordinator } from "../../src/main/desktop/coordinator";
import { desktopWorkerCommand, desktopWorkerEvent } from "../../src/main/desktop/worker-protocol";
import type { RuntimeProcessRecord } from "../../src/main/runtime-supervisor-types";
import type { DesktopAction, DesktopEndReason, DesktopEvent, DesktopOwner, DesktopResult } from "../../src/node/desktop-protocol";
import { parseRuntimeWorkerCommand, parseRuntimeWorkerEvent } from "../../src/node/runtime-process-protocol";
import { DesktopBridgeClient } from "../../src/server/runtime/desktop-bridge-client";

function owner(): DesktopOwner {
  return { projectId: randomUUID(), conversationId: randomUUID(), turnId: randomUUID(), runId: randomUUID(), sessionId: randomUUID() };
}

const start = {
  kind: "start", scope: "window", provider: "codex", control: true, images: false, fullAccess: false, initial: { kind: "observe" },
} as const;
const observe = { kind: "observe" } as const;
const ok = { ok: true, text: "{}" } as const;

function setup() {
  const record = {} as RuntimeProcessRecord;
  const post = vi.fn();
  const accepts = vi.fn(() => true);
  const session = {
    perform: vi.fn(async (_action: DesktopAction): Promise<DesktopResult> => ok),
    close: vi.fn(async () => true),
  };
  const create = vi.fn((_end: (code: DesktopEndReason) => void) => session);
  const coordinator = new DesktopCoordinator({ desktopSession: create, accepts, post });
  const identity = owner();
  const request = async (action: DesktopAction, binding = identity, runtime = record) => {
    const requestId = randomUUID();
    coordinator.handle(runtime, { type: "runtime.desktop-request", requestId, action, owner: binding });
    await Promise.resolve();
    return post.mock.calls.find(([, reply]) => reply.requestId === requestId)?.[1]?.result;
  };
  return { coordinator, record, identity, create, accepts, session, post, request };
}

afterEach(() => vi.useRealTimers());

describe("desktop IPC", () => {
  it("only accepts strict, bounded messages at both boundaries", () => {
    const request = { type: "runtime.desktop-request", owner: owner(), requestId: randomUUID(), action: start };
    const close = { type: "runtime.desktop-close", owner: request.owner };
    const response = { type: "runtime.desktop-result", requestId: request.requestId, result: ok };
    expect(parseRuntimeWorkerEvent(request)).toEqual(request);
    expect(parseRuntimeWorkerEvent(close)).toEqual(close);
    expect(parseRuntimeWorkerCommand(response)).toEqual(response);
    expect(parseRuntimeWorkerEvent({ ...request, owner: { ...request.owner, projectId: "fake" } })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...close, token: randomUUID() })).toBeNull();
    const observationId = randomUUID();
    for (const action of [
      { ...start, provider: "other" }, { ...start, handle: 12 }, { ...observe, control: true },
      { ...start, initial: { kind: "windows" } }, { ...start, initial: { ...observe, pid: 56 } },
      { ...observe, title: "Test" }, { ...observe, pid: 0 },
      { kind: "click", observationId, point: { x: 0, y: 1 }, ref: "e1" },
      { kind: "click", observationId }, { kind: "click", observationId, point: { x: 0, y: -1 } },
      { kind: "scroll", observationId, ref: "e0" }, { kind: "type", observationId, ref: "e2", text: "one\ntwo" },
      { kind: "type", observationId, ref: "e2", text: "x".repeat(1001) }, { kind: "keypress", observationId, key: "Ctrl+Shift+Y" },
      { kind: "drag", observationId, start: { x: 1, y: 1 } }, { kind: "move", observationId, point: { x: 0.1, y: 1 } },
      { kind: "scroll", observationId, point: { x: 0, y: 1 }, dy: 0 }, { ...start, initial: { ...observe, display: 1 } },
      { kind: "accept", token: randomUUID() },
    ]) {
      expect(parseRuntimeWorkerEvent({ ...request, action })).toBeNull();
      expect(desktopWorkerCommand.safeParse({ kind: "perform", action }).success).toBe(false);
    }
    for (const result of [{ ...ok, image: "iVBORw0KGgo" + "!".repeat(25) }, { ...ok, text: "本".repeat(12_000) },
      { ok: false, code: "wrong" }, { ok: false, code: "stale", detail: "private" }]) {
      expect(parseRuntimeWorkerCommand({ ...response, result })).toBeNull();
      expect(desktopWorkerEvent.safeParse({ kind: "result", result }).success).toBe(false);
    }
    expect(desktopWorkerCommand.safeParse({ kind: "perform", action: start }).success).toBe(false);
    expect(desktopWorkerEvent.safeParse({ kind: "confirm", token: null, app: "", title: "", label: "" }).success).toBe(false);
  });

  it("validates response correlation and cancels pending requests without accepting late replies", async () => {
    const events: DesktopEvent[] = [];
    const client = new DesktopBridgeClient((event) => events.push(event));
    const identity = owner();
    const controller = new AbortController();
    const result = client.perform(identity, start, controller.signal);
    expect(await client.perform(identity, observe, controller.signal)).toEqual({ ok: false, code: "busy" });
    const first = events[0]!;
    if (first.type !== "runtime.desktop-request") throw new Error("Missing request");
    client.handle({ type: "runtime.desktop-result", result: ok, requestId: randomUUID() });
    controller.abort();
    expect((await result).ok).toBe(false);
    expect(events[1]).toEqual({ type: "runtime.desktop-close", owner: identity });
    client.handle({ type: "runtime.desktop-result", result: ok, requestId: first.requestId });
    expect((await client.perform(identity, start, controller.signal)).ok).toBe(false);
    expect(events).toHaveLength(2);
  });

  it.each(["Ada\u0000", "Ada\n", "Ada\u2028", "Ada\u2029", "Ada\ud800"])("rejects unsafe single-line input %j", (text) => {
    const action = { kind: "type", observationId: randomUUID(), ref: "e1", text };
    expect(desktopWorkerCommand.safeParse({ kind: "perform", action }).success).toBe(false);
  });

  it("settles cancellation even when the runtime channel has already closed", async () => {
    const client = new DesktopBridgeClient((event) => {
      if (event.type === "runtime.desktop-close") throw new Error("Channel closed");
    });
    const controller = new AbortController();
    const identity = owner();
    const pending = client.perform(identity, { kind: "click", ref: "e1", observationId: randomUUID() }, controller.signal);
    controller.abort();
    expect(await pending).toEqual({ ok: false, code: "uncertain" });
    expect(() => client.close(identity)).not.toThrow();
  });

  it("cancels a pending observation and rejects new work when the runtime closes", async () => {
    vi.useFakeTimers();
    const post = vi.fn();
    const client = new DesktopBridgeClient(post);
    const identity = owner();
    const signal = new AbortController().signal;
    const pending = client.perform(identity, start, signal);
    client.shutdown();
    expect(await pending).toEqual({ ok: false, code: "stopped" });
    expect(post).toHaveBeenLastCalledWith({ type: "runtime.desktop-close", owner: identity });
    expect(await client.perform(identity, start, signal)).toEqual({ ok: false, code: "stopped" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds unresponsive workers and cleans up the timer on success", async () => {
    vi.useFakeTimers();
    const post = vi.fn();
    const client = new DesktopBridgeClient(post);
    const signal = new AbortController().signal;
    const pending = client.perform(owner(), { kind: "click", ref: "e1", observationId: randomUUID() }, signal);
    vi.advanceTimersByTime(140_000);
    expect(post).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10_001);
    expect(await pending).toEqual({ ok: false, code: "uncertain" });
    const next = client.perform(owner(), start, signal);
    vi.advanceTimersByTime(150_000);
    client.handle({ type: "runtime.desktop-result", requestId: post.mock.lastCall![0].requestId, result: ok });
    expect(await next).toEqual(ok);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("desktop session ownership", () => {
  it("binds an exclusive grant to the exact runtime generation, project, thread, turn and run", async () => {
    const { request, record, identity, coordinator, session } = setup();
    expect(await request(observe)).toEqual({ ok: false, code: "stopped" });
    expect(await request(start)).toEqual(ok);
    expect(await request(start, owner())).toEqual({ ok: false, code: "busy" });
    expect(await request(observe, identity, {} as RuntimeProcessRecord)).toEqual({ ok: false, code: "stopped" });
    for (const key of Object.keys(identity)) {
      const wrong = { ...identity, [key]: randomUUID() };
      coordinator.handle(record, { type: "runtime.desktop-close", owner: wrong });
      expect(await request(observe, wrong)).toEqual({ ok: false, code: "stopped" });
    }
    expect(await request(observe)).toEqual(ok);
    expect(session.perform).toHaveBeenCalledTimes(2);
    expect(session.close).not.toHaveBeenCalled();
    coordinator.handle(record, { type: "runtime.desktop-close", owner: identity });
    expect(await coordinator.drain(record)).toBe(true);
    expect(await request(start)).toEqual({ ok: false, code: "stopped" });
    expect(session.close).toHaveBeenCalledOnce();
  });

  it("discards late successes after local Stop or supervisor shutdown", async () => {
    const { request, record, create, session, coordinator, post } = setup();
    let deliver!: (result: DesktopResult) => void;
    session.perform.mockReturnValueOnce(new Promise((resolve) => { deliver = resolve; }));
    const active = request(start);
    expect(await request(observe)).toEqual({ ok: false, code: "busy" });
    create.mock.calls[0]![0]("stopped");
    deliver(ok);
    await active;
    expect(await coordinator.shutdown()).toBe(true);
    expect(coordinator.hasOperations(record)).toBe(false);
    expect(post).toHaveBeenLastCalledWith(record, expect.objectContaining({ result: { ok: false, code: "stopped" } }));
    expect(session.close).toHaveBeenCalledOnce();
  });

  it("reports idle Stop and expiry to the owning server before the next turn", async () => {
    const { request, record, create, coordinator, post, identity } = setup();
    expect(await request(start)).toEqual(ok);
    create.mock.calls[0]![0]("expired");
    const event = post.mock.lastCall![1];
    expect(parseRuntimeWorkerCommand(event)).toEqual({ type: "runtime.desktop-ended", owner: identity, code: "expired" });
    expect(parseRuntimeWorkerCommand({ ...event, code: "fake" })).toBeNull();
    const client = new DesktopBridgeClient(vi.fn());
    const ended = vi.fn();
    client.onEnded(ended);
    client.handle(event);
    expect(ended).toHaveBeenCalledExactlyOnceWith(identity, "expired");
    expect(await coordinator.drain(record)).toBe(true);
    expect(await request(start, owner())).toEqual(ok);
  });

  it("bounds shutdown but accepts a late exit before allowing replacement", async () => {
    vi.useFakeTimers();
    const { request, session, coordinator, record } = setup();
    let exited!: (confirmed: boolean) => void;
    session.close.mockReturnValueOnce(new Promise((resolve) => { exited = resolve; }));
    await request(start);
    const drained = coordinator.shutdown();
    vi.advanceTimersByTime(3_001);
    expect(await drained).toBe(false);
    expect(await request(start, owner())).toEqual({ ok: false, code: "busy" });
    exited(true);
    expect(await coordinator.drain(record)).toBe(true);
    expect(await request(start, owner())).toEqual(ok);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses replacement while native process exit is unconfirmed and drops obsolete replies", async () => {
    const { request, session, coordinator, accepts, post, record } = setup();
    session.close.mockResolvedValueOnce(false);
    await request(start);
    expect(await coordinator.shutdown()).toBe(false);
    expect(coordinator.hasOperations(record)).toBe(true);
    expect(await request(start, owner())).toEqual({ ok: false, code: "busy" });
    accepts.mockReturnValue(false);
    await request(observe);
    expect(post).toHaveBeenCalledTimes(2);
  });
});
