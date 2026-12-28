import type { Element } from "@crowecawcaw/xa11y";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopResult } from "../../src/node/desktop-protocol";
import { DesktopDriver } from "../../src/main/desktop/driver";
import { permittedApp, sameTarget, type DesktopTarget } from "../../src/main/desktop/target";

const frame = { x: -380, y: 50, width: 320, height: 200 };

function element(name: string, y: number, role = "button") {
  const item = {
    name, role, pid: 781, raw: {}, enabled: true, visible: true, hiddenReason: null as string | null,
    bounds: { x: frame.x + 20, y: frame.y + y, width: 100, height: 24 } as typeof frame | null,
    editable: role === "text_field", password: false, value: "", stableId: null as string | null,
    actions: role === "button" ? ["press"] : ["focus"], focusable: true, focused: false,
    children: vi.fn(async (): Promise<Element[]> => []),
    sameAs: vi.fn(async (other: unknown): Promise<boolean> => other === item),
    press: vi.fn(async () => undefined), focus: vi.fn(async () => undefined),
    scrollIntoView: vi.fn(async () => undefined), setValue: vi.fn(async (_value: string) => undefined),
  };
  return item;
}

function fixture({ control = true, images = false, fullAccess = false } = {}) {
  const root = element("Sample", 0, "window");
  root.bounds = frame;
  const field = element("Name", 24, "text_field");
  field.value = "private name";
  const password = element("Passphrase", 62, "text_field");
  password.password = true;
  password.value = "private credential";
  const button = element("Preview", 110);
  const bottom = element("Details", 420);
  bottom.visible = false;
  bottom.hiddenReason = "scrolled_out";
  const children = [field, password, button, bottom];
  root.children.mockImplementation(async () => children as unknown as Element[]);
  const target: DesktopTarget = { element: root as unknown as Element, pid: root.pid, id: 401, app: "Workshop", title: "Test", frame };
  const io = {
    current: vi.fn(async (): Promise<DesktopTarget | null> => target),
    confirm: vi.fn(async (_label: string) => true),
    pixels: vi.fn(async () => ({ width: 640, height: 400, pixels: Buffer.alloc(640 * 400 * 4, 255) })),
  };
  const driver = new DesktopDriver(io, target, { kind: "start", control, images, provider: "codex", fullAccess, initial: { kind: "observe" } });
  const observe = () => driver.perform({ kind: "observe" });
  return { driver, root, field, password, button, bottom, target, io, observe, children };
}

function read(result: DesktopResult) {
  if (!result.ok) throw new Error(result.code);
  return JSON.parse(result.text) as {
    observationId: string; width: number; height: number; screenshot: boolean;
    untrustedWindowContent: Array<{ ref?: string; label?: string; action?: string }>;
  };
}

afterEach(() => vi.useRealTimers());

describe("native window inspection", () => {
  it("uses window-local coordinates on a scaled display, masks fields and never returns their values", async () => {
    const { observe, driver, button, password } = fixture({ images: true });
    const first = await observe();
    const snapshot = read(first);
    expect(snapshot).toMatchObject({ width: 640, height: 400, screenshot: true });
    expect(snapshot.untrustedWindowContent).toMatchObject([
      { ref: "e1", redacted: true, action: "setValue" },
      { ref: "e2", label: "Preview", bounds: { x: 40, y: 220, width: 200, height: 48 } },
      { ref: "e3", action: "scrollIntoView" },
    ]);
    if (!first.ok || !first.image) throw new Error("Missing observation.");
    expect(first.text).not.toMatch(/private|Passphrase/u);
    const image = await loadImage(Buffer.from(first.image, "base64"));
    const ctx = createCanvas(image.width, image.height).getContext("2d");
    ctx.drawImage(image, 0, 0);
    for (const y of [48, 122, 170]) expect(Array.from(ctx.getImageData(40, y, 1, 1).data)).toEqual([36, 36, 36, 255]);
    expect(ctx.getImageData(35, 122, 1, 1).data[0]).toBe(255);
    const input = { kind: "click", observationId: snapshot.observationId, point: { x: 90, y: 222 } } as const;
    button.press.mockImplementationOnce(async () => { button.name = "Ready"; });
    const next = read(await driver.perform(input));
    expect(next.observationId).not.toBe(snapshot.observationId);
    expect(next.untrustedWindowContent[1]?.label).toBe("Ready");
    expect(await driver.perform(input)).toEqual({ ok: false, code: "stale" });
    expect(button.press).toHaveBeenCalledOnce();
    expect(password.setValue).not.toHaveBeenCalled();
  });

  it("limits keyboard and scroll to exposed controls and returns fresh text without taking screenshots", async () => {
    const { driver, observe, io, field, button, bottom } = fixture();
    let state = read(await observe());
    expect(state.screenshot).toBe(false);
    state = read(await driver.perform({ kind: "type", observationId: state.observationId, ref: "e1", text: "Ada" }));
    expect(field.setValue).toHaveBeenCalledWith("Ada");
    field.focus.mockImplementationOnce(async () => { field.focused = true; });
    state = read(await driver.perform({ kind: "keypress", observationId: state.observationId, key: "Tab" }));
    expect(field.focus).toHaveBeenCalledOnce();
    button.focus.mockImplementationOnce(async () => { field.focused = false; button.focused = true; });
    state = read(await driver.perform({ kind: "keypress", observationId: state.observationId, key: "Tab" }));
    state = read(await driver.perform({ kind: "keypress", observationId: state.observationId, key: "Enter" }));
    expect(button.press).toHaveBeenCalledOnce();
    read(await driver.perform({ kind: "scroll", observationId: state.observationId, ref: "e3" }));
    expect(bottom.scrollIntoView).toHaveBeenCalledOnce();
    expect(io.pixels).not.toHaveBeenCalled();
  });

  it("rejects overlapping or out of bounds points, wrong control types and invisible clicks", async () => {
    const { driver, observe, button, bottom } = fixture();
    bottom.bounds = button.bounds;
    bottom.visible = true;
    for (const input of [
      { kind: "click", point: { x: 30, y: 120 } }, { kind: "click", point: { x: 320, y: 5 } },
      { kind: "type", ref: "e2", text: "example" }, { kind: "keypress", key: "Space" },
    ] as const) {
      expect(await driver.perform({ ...input, observationId: read(await observe()).observationId })).toEqual({ ok: false, code: "target" });
    }
    bottom.visible = false;
    expect(await driver.perform({ kind: "click", ref: "e3", observationId: read(await observe()).observationId })).toEqual({ ok: false, code: "target" });
    expect(button.press).not.toHaveBeenCalled();
    expect(bottom.press).not.toHaveBeenCalled();
  });

  it("refuses partial, unlocated or shifting masks", async () => {
    const empty = fixture({ images: true });
    empty.children.length = 0;
    expect(await empty.observe()).toEqual({ ok: false, code: "incomplete" });
    expect(empty.io.pixels).not.toHaveBeenCalled();
    const missing = fixture({ images: true });
    missing.password.bounds = null;
    expect(await missing.observe()).toEqual({ ok: false, code: "incomplete" });
    expect(missing.io.pixels).not.toHaveBeenCalled();
    const partial = fixture({ images: true });
    partial.root.children.mockRejectedValueOnce(new Error("access revoked"));
    expect(await partial.observe()).toEqual({ ok: false, code: "incomplete" });
    const moving = fixture({ images: true });
    moving.io.pixels.mockImplementationOnce(async () => {
      moving.field.bounds = { ...moving.field.bounds!, x: 0 };
      return { width: 640, height: 400, pixels: Buffer.alloc(640 * 400 * 4) };
    });
    expect(await moving.observe()).toEqual({ ok: false, code: "incomplete" });
  });

  it.each(["APIKey", "Access Token", "OTP", "Card number", "Verification Code"])("does not expose %s or its children", async (name) => {
    const { field, observe } = fixture();
    field.stableId = name;
    const state = read(await observe());
    expect(state.untrustedWindowContent.some((node) => node.action === "setValue")).toBe(false);
    expect(field.children).not.toHaveBeenCalled();
  });

  it.each(["Inertia", "Terminal", "1Password", "consent.exe", "Windows Security", "Keychain Access", "PowerShell"])("blocks %s", (app) => {
    expect(permittedApp(app, "Untitled")).toBe(false);
  });
});

describe("window ownership and uncertain outcomes", () => {
  it("requires unchanged identity, title, process and geometry", async () => {
    const { target } = fixture();
    for (const patch of [{ id: 0 }, { pid: 782 }, { title: "Other" }, { frame: { ...frame, width: 322 } }, { element: fixture().target.element }]) {
      expect(await sameTarget(target, { ...target, ...patch })).toBe(false);
    }
    expect(await sameTarget(target, null)).toBe(false);
  });

  it("detects an identical-looking replacement, an expired observation, and takeover", async () => {
    const { observe, driver, children, io, button } = fixture();
    const click = async () => ({ kind: "click", observationId: read(await observe()).observationId, ref: "e2" }) as const;
    const first = await click();
    const replacement = element("Preview", 110);
    children[2] = replacement;
    expect(await driver.perform(first)).toEqual({ ok: false, code: "stale" });
    vi.useFakeTimers();
    const expired = await click();
    vi.advanceTimersByTime(91_000);
    expect(await driver.perform(expired)).toEqual({ ok: false, code: "stale" });
    const switched = await click();
    io.current.mockResolvedValueOnce(null);
    expect(await driver.perform(switched)).toEqual({ ok: false, code: "changed" });
    expect(await observe()).toEqual({ ok: false, code: "stopped" });
    expect(button.press).not.toHaveBeenCalled();
    expect(replacement.press).not.toHaveBeenCalled();
  });

  it("does not transfer input to another control while the user is confirming", async () => {
    const { driver, observe, button, io } = fixture();
    button.name = "Submit";
    io.confirm.mockImplementationOnce(async () => { button.name = "Delete"; return true; });
    const { observationId } = read(await observe());
    expect(await driver.perform({ kind: "click", observationId, ref: "e2" })).toEqual({ ok: false, code: "stale" });
    expect(io.confirm).toHaveBeenCalledWith("Submit");
    expect(button.press).not.toHaveBeenCalled();
  });

  it("detects edits to masked inputs before acting on the form", async () => {
    const { children, driver, observe, button } = fixture({ fullAccess: true });
    const { observationId } = read(await observe());
    children[0] = { ...children[0]!, value: "edited manually" };
    expect(await driver.perform({ kind: "click", observationId, ref: "e2" })).toEqual({ ok: false, code: "stale" });
    expect(button.press).not.toHaveBeenCalled();
  });

  it("declines risky actions and enforces view-only independently of server checks", async () => {
    for (const control of [true, false]) {
      const { driver, observe, io, button } = fixture({ control });
      button.name = "Delete all";
      io.confirm.mockResolvedValueOnce(false);
      const { observationId } = read(await observe());
      expect(await driver.perform({ kind: "click", observationId, ref: "e2" })).toEqual({ ok: false, code: control ? "denied" : "protected" });
      expect(button.press).not.toHaveBeenCalled();
    }
  });

  it("uses the existing Full Access grant for submissions and still consumes the observation once", async () => {
    const { driver, observe, io, button } = fixture({ fullAccess: true });
    button.name = "Submit";
    const action = { kind: "click", observationId: read(await observe()).observationId, ref: "e2" } as const;
    expect((await driver.perform(action)).ok).toBe(true);
    expect(io.confirm).not.toHaveBeenCalled();
    expect(await driver.perform(action)).toEqual({ ok: false, code: "stale" });
    expect(button.press).toHaveBeenCalledOnce();
  });

  it("never retries native input after an ambiguous failure", async () => {
    const { driver, observe, button } = fixture();
    button.press.mockRejectedValueOnce(new Error("application closed"));
    const action = { kind: "click", observationId: read(await observe()).observationId, ref: "e2" } as const;
    expect(await driver.perform(action)).toEqual({ ok: false, code: "uncertain" });
    expect(await driver.perform(action)).toEqual({ ok: false, code: "stopped" });
    expect(button.press).toHaveBeenCalledOnce();
  });

  it("bounds the action loop and rejects concurrent work", async () => {
    const { observe } = fixture();
    const first = observe();
    expect(await observe()).toEqual({ ok: false, code: "busy" });
    expect((await first).ok).toBe(true);
    for (let i = 1; i < 60; i++) expect((await observe()).ok).toBe(true);
    expect(await observe()).toEqual({ ok: false, code: "expired" });
  });
});
