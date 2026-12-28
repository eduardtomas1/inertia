import { randomFillSync } from "node:crypto";
import type { InputSim } from "@crowecawcaw/xa11y";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopResultSchema, type DesktopInput, type DesktopResult, type DesktopStart } from "../../src/node/desktop-protocol";
import type { DesktopTree } from "../../src/main/desktop/controls";
import { ScreenDriver } from "../../src/main/desktop/screen-driver";
import { displayLayout, displayOf, surfaceAt, windowList, type ScreenWindow } from "../../src/main/desktop/screen-windows";

const frame = { x: 0, y: 0, width: 640, height: 480 };
const left = { x: -320, y: -100, width: 320, height: 200 };
const window: ScreenWindow = {
  pid: 82, id: 8, app: "Paint", title: "Test", bounds: frame, blocked: false, active: true, minimized: false,
};
const panel = { ...window, pid: 21, id: 4, title: "Private", blocked: true, active: false, bounds: { ...frame, width: 60, height: 60 } };
const empty: DesktopTree = {
  nodes: [], controls: [], masks: [], truncated: false, hiddenFocus: false, protectedFocus: false, protectedBounds: [],
};

function fixture(options: Partial<DesktopStart> = {}) {
  const grant: DesktopStart = {
    scope: "desktop", kind: "start", initial: { kind: "observe" }, provider: "codex",
    images: false, fullAccess: true, control: true, ...options,
  };
  const device = {
    click: vi.fn(), moveTo: vi.fn(), drag: vi.fn(), scroll: vi.fn(), typeText: vi.fn(), chord: vi.fn(), press: vi.fn(),
  };
  const io = {
    device: () => device as unknown as InputSim,
    held: vi.fn(() => false),
    pixels: vi.fn(async (region: typeof frame) => ({
      width: region.width * 2, height: region.height * 2, pixels: Buffer.alloc(region.width * region.height * 16, 255),
      mappingAvailable: true, effectiveRegion: region,
    })),
    windows: vi.fn(async (): Promise<ScreenWindow[]> => [window]),
    observed: vi.fn(), confirm: vi.fn(async (_prompt: { label: string; app: string; title: string }) => true),
    tree: vi.fn(async (): Promise<DesktopTree | undefined> => empty),
  };
  const driver = new ScreenDriver(io, [frame, left], grant);
  const observe = (display?: number) => driver.perform({ kind: "observe", display });
  const act = async (input: DesktopInput) => {
    const result = driver.perform(input);
    await vi.advanceTimersByTimeAsync(200);
    return result;
  };
  return { driver, device, io, observe, act };
}

function data(result: DesktopResult) {
  if (!result.ok) throw new Error(result.code);
  return JSON.parse(result.text) as { observationId: string; display: number; app?: string; width: number; height: number };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("whole desktop", () => {
  it("keeps Full Access active across repeated use and closes after five idle minutes", async () => {
    const { observe, driver } = fixture();
    expect((await observe()).ok).toBe(true);
    for (let i = 0; i < 2; i++) {
      await vi.advanceTimersByTimeAsync(240_000);
      expect((await observe()).ok).toBe(true);
    }
    for (let i = 0; i < 121; i++) expect((await driver.perform({ kind: "windows" })).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(301_000);
    expect(await observe()).toEqual({ ok: false, code: "expired" });
    expect(await observe()).toEqual({ ok: false, code: "stopped" });
  });

  it("limits supervised use to five minutes or 120 calls even with continuous activity", async () => {
    const { observe, driver } = fixture({ fullAccess: false });
    for (let i = 0; i < 120; i++) expect((await driver.perform({ kind: "windows" })).ok).toBe(true);
    expect(await observe()).toEqual({ ok: false, code: "expired" });
    const next = fixture({ fullAccess: false });
    await vi.advanceTimersByTimeAsync(240_000);
    expect((await next.observe()).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await next.observe()).toEqual({ ok: false, code: "expired" });
  });

  it("uses display coordinates, permits a canvas without accessibility controls and follows a new app", async () => {
    const { io, device, observe, act } = fixture();
    io.tree.mockResolvedValue(undefined);
    const { observationId } = data(await observe(2));
    const notes = { ...window, id: 9, pid: 84, bounds: left, app: "Notes" };
    device.click.mockImplementation(() => io.windows.mockResolvedValue([notes, { ...window, active: false }]));
    const input = { kind: "click", point: { x: 20, y: 49 }, button: "right", count: 2, modifiers: ["Shift"], observationId } as const;
    const result = await act({ ...input, modifiers: [...input.modifiers] });
    expect(device.click).toHaveBeenCalledWith([-300, -51], { button: "right", count: 2, held: ["Shift"] });
    expect(data(result)).toMatchObject({ display: 2, app: "Notes" });
    expect(await act({ ...input, modifiers: [] })).toEqual({ ok: false, code: "stale" });
    expect(device.click).toHaveBeenCalledOnce();
    expect(io.confirm).not.toHaveBeenCalled();
  });

  it("maps high-DPI image pixels to the desktop and masks only visible parts of protected windows", async () => {
    const { io, device, observe, act } = fixture({ images: true });
    const field = { ...frame, x: 90, y: 40, width: 20, height: 9 };
    io.tree.mockResolvedValue({ ...empty, masks: [field] });
    io.windows.mockResolvedValue([panel, window, { ...panel, bounds: frame }]);
    const result = await observe();
    expect(data(result)).toMatchObject({ width: 1280, height: 960 });
    if (!result.ok || !result.image) throw new Error("Missing image");
    const context = createCanvas(1280, 960).getContext("2d");
    context.drawImage(await loadImage(Buffer.from(result.image, "base64")), 0, 0);
    const brightness = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[0];
    expect([brightness(50, 50), brightness(200, 89), brightness(300, 300)]).toEqual([36, 36, 255]);
    await act({ kind: "move", observationId: data(result).observationId, point: { x: 1279, y: 959 } });
    expect(device.moveTo).toHaveBeenCalledWith([639, 479]);
    expect(JSON.stringify(result.text)).not.toContain("Private");
  });

  it("fits busy screens within a small event frame without changing coordinates or revealing fields", async () => {
    const { io, observe } = fixture({ provider: "kimi", images: true });
    const pixels = Buffer.alloc(1280 * 960 * 4);
    randomFillSync(pixels);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    io.pixels.mockResolvedValueOnce({ width: 1280, height: 960, pixels, mappingAvailable: true, effectiveRegion: frame });
    io.tree.mockResolvedValue({ ...empty, masks: [{ x: 80, y: 80, width: 180, height: 70 }] });
    const result = desktopResultSchema.parse(await observe());
    if (!result.ok || !result.image) throw new Error("Missing image");
    expect(result.image).toMatch(/^\/9j\//u);
    expect(result.image.length + 2 * 32 * 1024).toBeLessThan(1024 * 1024);
    const image = await loadImage(Buffer.from(result.image, "base64"));
    expect([image.width, image.height]).toEqual([1280, 960]);
    const context = createCanvas(1280, 960).getContext("2d");
    context.drawImage(image, 0, 0);
    expect(context.getImageData(240, 200, 1, 1).data[0]).toBeLessThan(42);
  });

  it("runs real input gestures with fresh observations and no per-action Full Access prompts", async () => {
    const { io, device, observe, act } = fixture();
    let observation = data(await observe());
    const point = { x: 34, y: 23 };
    for (const step of [
      { kind: "drag", start: point, end: { x: 120, y: 55 } },
      { kind: "scroll", point, dx: 3, dy: -2 }, { kind: "keypress", key: "Ctrl+A" },
      { kind: "type", text: "Hello" }, { kind: "keypress", key: "ArrowUp" },
    ] as const) {
      const current = await act({ ...step, observationId: observation.observationId });
      expect(data(current).observationId).not.toBe(observation.observationId);
      observation = data(current);
    }
    expect(device.drag).toHaveBeenCalledWith([34, 23], [120, 55], expect.objectContaining({ duration: 300 }));
    expect(device.scroll).toHaveBeenCalledWith([34, 23], 3, -2);
    expect(device.chord).toHaveBeenCalledWith("a", ["Ctrl"]);
    expect(device.typeText).toHaveBeenCalledWith("Hello");
    expect(device.press).toHaveBeenCalledWith("ArrowUp");
    expect(io.confirm).not.toHaveBeenCalled();
    expect(io.pixels).not.toHaveBeenCalled();
  });

  it("identifies the app under an unlabeled target and shows modifiers and both drag endpoints", async () => {
    const { io, device, observe, act } = fixture({ fullAccess: false });
    io.windows.mockResolvedValue([
      { ...window, bounds: { ...frame, width: 300 } },
      { ...window, id: 8, pid: 87, title: "Agenda", app: "Notes", active: false },
    ]);
    const end = { x: 550, y: 40 };
    const click = await act({ kind: "click", point: end, observationId: data(await observe()).observationId,
      count: 2, modifiers: ["Ctrl"], button: "right" });
    expect(io.confirm).toHaveBeenLastCalledWith({
      app: "Notes", title: "Agenda", label: "Ctrl+double-right-click an unlabeled spot near the top right of the screen",
    });
    await act({ kind: "drag", start: { x: 40, y: 440 }, end, observationId: data(click).observationId, modifiers: ["Alt"] });
    expect(io.confirm).toHaveBeenLastCalledWith({
      app: "Paint → Notes", title: "Test → Agenda", label: "Alt+drag from the bottom left to the top right of the screen",
    });
    expect(device.click).toHaveBeenCalledOnce();
    expect(device.drag).toHaveBeenCalledOnce();
  });

  it("acknowledges local controls without confusing an obscured field with its covering window", async () => {
    const { io, device, act, observe } = fixture({ fullAccess: false });
    io.windows.mockResolvedValue([panel, window]);
    const control = {
      label: "Project name", op: "setValue", bounds: frame, ref: "e1", state: "name", focused: false,
      element: { focusable: true, sameAs: vi.fn(async () => true), value: "" },
    };
    io.tree.mockResolvedValue({ ...empty, controls: [control] } as unknown as DesktopTree);
    const observationId = data(await observe()).observationId;
    const hidden = await act({ kind: "click", observationId, point: { x: 30, y: 30 } });
    expect(hidden).toEqual({ ok: false, code: "protected" });
    expect(io.confirm).not.toHaveBeenCalled();
    await act({ kind: "click", observationId: data(await observe()).observationId, point: { x: 220, y: 80 } });
    expect(io.confirm).not.toHaveBeenCalled();
    expect(device.click).toHaveBeenCalledOnce();
    await act({ kind: "click", button: "right", observationId: data(await observe()).observationId, point: { x: 220, y: 80 } });
    expect(io.confirm).toHaveBeenCalledWith({ label: "Right-click “Project name”", app: "Paint", title: "Test" });
  });

  it("withholds sensitive app names from the model and the local status line", async () => {
    const { io, observe } = fixture();
    io.windows.mockResolvedValue([{ ...window, app: "Passwords", title: "Sensitive", blocked: true }]);
    const result = await observe();
    expect(JSON.stringify(result)).not.toMatch(/Passwords|Sensitive/u);
    expect(io.observed).toHaveBeenCalledWith("", "Desktop", true);
    expect(io.tree).not.toHaveBeenCalled();
  });

  it("rejects mismatched captures and display boundaries before dispatch", async () => {
    const { observe, act, device } = fixture();
    expect(await observe(3)).toEqual({ ok: false, code: "display" });
    const { observationId } = data(await observe());
    expect(await act({ kind: "drag", observationId, start: { x: 2, y: 2 }, end: { x: 640, y: 10 } })).toEqual({ ok: false, code: "target" });
    expect(device.drag).not.toHaveBeenCalled();
    const wrong = fixture({ images: true });
    wrong.io.pixels.mockResolvedValueOnce({ effectiveRegion: left, width: 640, height: 480, mappingAvailable: true, pixels: Buffer.alloc(0) });
    expect(await wrong.observe()).toEqual({ ok: false, code: "incomplete" });
  });

  it.each(["focus", "overlay", "field", "hidden focus", "approval"] as const)("rechecks a changed %s without sending input", async (change) => {
    const { io, device, observe, act } = fixture({ fullAccess: false });
    const { observationId } = data(await observe());
    if (change === "focus") io.windows.mockResolvedValue([{ ...window, id: 45 }]);
    if (change === "overlay") io.windows.mockResolvedValue([panel, window]);
    if (change === "field") io.tree.mockResolvedValue({ ...empty, masks: [frame] });
    if (change === "hidden focus") io.tree.mockResolvedValue({ ...empty, hiddenFocus: true });
    if (change === "approval") io.confirm.mockImplementation(async () => {
      io.windows.mockResolvedValue([{ ...window, title: "Other" }]);
      return true;
    });
    expect(await act({ kind: "click", point: { x: 10, y: 10 }, observationId })).toEqual({ ok: false, code: "stale" });
    expect(io.confirm).toHaveBeenCalledTimes(change === "approval" ? 1 : 0);
    expect(device.click).not.toHaveBeenCalled();
  });

  it("blocks protected input, offers an app switch from Inertia and honors a local rejection", async () => {
    const { io, device, observe, act } = fixture({ fullAccess: false });
    io.windows.mockResolvedValue([{ ...window, blocked: true }]);
    const fresh = async () => data(await observe()).observationId;
    expect(await act({ kind: "type", text: "Text", observationId: await fresh() })).toEqual({ ok: false, code: "protected" });
    expect(await act({ kind: "click", point: { x: 30, y: 25 }, observationId: await fresh() })).toEqual({ ok: false, code: "protected" });
    expect((await act({ kind: "keypress", key: "Alt+Tab", observationId: await fresh() })).ok).toBe(true);
    expect(device.chord).toHaveBeenCalledWith("Tab", ["Alt"]);
    io.windows.mockResolvedValue([window]);
    io.tree.mockResolvedValue({ ...empty, protectedFocus: true, protectedBounds: [frame] });
    expect(await act({ kind: "type", text: "Text", observationId: await fresh() })).toEqual({ ok: false, code: "protected" });
    io.tree.mockResolvedValue(empty);
    io.confirm.mockResolvedValue(false);
    expect(await act({ kind: "keypress", key: "Enter", observationId: await fresh() })).toEqual({ ok: false, code: "denied" });
    expect(await observe()).toEqual({ ok: false, code: "stopped" });
    expect(device.press).not.toHaveBeenCalled();
    expect(device.click).not.toHaveBeenCalled();
    expect(device.typeText).not.toHaveBeenCalled();
  });

  it("allows no activation or input in view-only mode and refuses stale or ambiguous selectors", async () => {
    const { io, driver, observe, act } = fixture({ control: false });
    const windows = [window, { ...window, active: false, title: "Other", id: 2 }];
    io.windows.mockResolvedValue(windows);
    for (const title of [undefined, "Other", "Not found"]) {
      expect(await driver.perform({ kind: "observe", pid: window.pid, title })).toEqual({ ok: false, code: "window" });
    }
    expect((await driver.perform({ kind: "observe", pid: window.pid, title: window.title })).ok).toBe(true);
    const { observationId } = data(await observe());
    expect(await act({ kind: "keypress", observationId, key: "Tab" })).toEqual({ ok: false, code: "protected" });
    expect(io.confirm).not.toHaveBeenCalled();
  });

  it("resamples when a popup arrives during capture and ignores fully covered windows", async () => {
    const { io, observe } = fixture({ images: true });
    const popup = { ...panel, blocked: false };
    io.windows.mockResolvedValueOnce([window]).mockResolvedValue([popup, window]);
    const pending = observe();
    await vi.advanceTimersByTimeAsync(200);
    expect((await pending).ok).toBe(true);
    expect(io.pixels).toHaveBeenCalledTimes(2);
    io.windows.mockResolvedValueOnce([popup, window, panel]);
    expect((await observe()).ok).toBe(true);
    expect(io.pixels).toHaveBeenCalledTimes(3);
  });

  it("distinguishes rejected input from a failed read after input was delivered", async () => {
    const { device, observe, act, io } = fixture();
    const failure = Object.assign(new Error("not delivered"), { delivery: "not_delivered" });
    const press = async () => act({ kind: "keypress", key: "Tab", observationId: data(await observe()).observationId });
    device.press.mockRejectedValueOnce(failure);
    expect(await press()).toEqual({ ok: false, code: "target" });
    device.press.mockImplementationOnce(() => { io.windows.mockRejectedValueOnce(failure); });
    expect(await press()).toEqual({ ok: false, code: "unverified" });
    expect((await observe()).ok).toBe(true);
    expect(device.press).toHaveBeenCalledTimes(2);
  });

  it("closes on uncertain delivery and cannot replay a stale or expired action", async () => {
    const { device, observe, act } = fixture();
    const old = data(await observe());
    vi.advanceTimersByTime(91_000);
    expect(await act({ kind: "keypress", key: "Tab", observationId: old.observationId })).toEqual({ ok: false, code: "stale" });
    device.press.mockRejectedValue(new Error("delivery unknown"));
    const action = { kind: "keypress", key: "Enter", observationId: data(await observe()).observationId } as const;
    expect(await act(action)).toEqual({ ok: false, code: "uncertain" });
    expect(await act(action)).toEqual({ ok: false, code: "stopped" });
    expect(device.press).toHaveBeenCalledOnce();
  });

  it("masks an uninspectable window, rejects input there and keeps app switching available", async () => {
    const { io, device, observe, act } = fixture({ images: true });
    io.tree.mockRejectedValue(new Error("Incomplete window."));
    const first = await observe();
    expect(data(first)).toMatchObject({ protectedWindow: true, truncated: true, untrustedWindowContent: [] });
    if (!first.ok || !first.image) throw new Error("Missing image");
    const ctx = createCanvas(1280, 960).getContext("2d");
    ctx.drawImage(await loadImage(Buffer.from(first.image, "base64")), 0, 0);
    expect(ctx.getImageData(25, 30, 1, 1).data[0]).toBe(36);
    expect(await act({ kind: "type", text: "test", observationId: data(first).observationId })).toEqual({ ok: false, code: "protected" });
    const current = data(await observe());
    device.chord.mockImplementation(() => {
      io.windows.mockResolvedValue([{ ...window, id: 32, app: "Notes" }]);
      io.tree.mockResolvedValue(empty);
    });
    expect(data(await act({ kind: "keypress", key: "Alt+Tab", observationId: current.observationId })).app).toBe("Notes");
    expect(device.typeText).not.toHaveBeenCalled();
  });

  it("discloses all text in the local prompt and waits for approval keys to be released", async () => {
    const { io, observe, driver, device } = fixture({ fullAccess: false });
    const text = "a".repeat(995) + "<end>";
    io.held.mockReturnValueOnce(true).mockReturnValueOnce(true);
    const result = driver.perform({ kind: "type", observationId: data(await observe()).observationId, text });
    await vi.advanceTimersByTimeAsync(35);
    expect(device.typeText).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect((await result).ok).toBe(true);
    expect(io.confirm).toHaveBeenCalledExactlyOnceWith({ app: "Paint", title: "Test", label: "Type 1000 characters", text });
    expect(device.typeText).toHaveBeenCalledExactlyOnceWith(text);
    io.held.mockReturnValue(true);
    const next = driver.perform({ kind: "keypress", key: "Enter", observationId: data(await observe()).observationId });
    await vi.advanceTimersByTimeAsync(1200);
    expect(await next).toEqual({ ok: false, code: "stale" });
    expect(device.press).not.toHaveBeenCalled();
  });

  it("keeps masking through translucent windows and skips click-through overlays in hit tests", () => {
    const behind = { ...panel, bounds: frame };
    const overlay = { ...window, translucent: true, clickThrough: true };
    expect(displayLayout([overlay, behind], frame).masks).toEqual([frame]);
    expect(surfaceAt([overlay, behind], { x: 25, y: 10 })).toBe(behind);
    expect(surfaceAt([{ ...overlay, clickThrough: false }, behind], { x: 25, y: 10 })?.id).toBe(window.id);
  });

  it("ignores changing background titles but still detects a new popup", async () => {
    const { io, observe } = fixture({ images: true });
    const ticker = { ...panel, blocked: false };
    io.windows.mockResolvedValueOnce([ticker, window]).mockResolvedValue([{ ...ticker, title: "Tick" }, window]);
    expect((await observe()).ok).toBe(true);
    expect(io.pixels).toHaveBeenCalledOnce();
  });

  it("orders displays and masks only the exposed portion behind a foreground app", () => {
    const box = { ...window, bounds: { x: 70, y: 60, width: 500, height: 360 } };
    expect(displayOf([frame, left], { ...left, x: -200 })).toBe(2);
    expect(displayLayout([box, { ...panel, bounds: frame }], frame).masks).toHaveLength(4);
    const list = JSON.parse(windowList([panel, window, { ...box, active: false }], [frame, left]));
    expect(list.displays).toHaveLength(2);
    expect(list.untrustedApps).toEqual([{ pid: window.pid, app: "Paint", active: true }]);
    expect(windowList([panel, window], [frame, left], panel.pid)).not.toContain("Private");
  });
});
