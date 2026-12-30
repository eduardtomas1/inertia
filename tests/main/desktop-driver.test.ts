import type { Element } from "@crowecawcaw/xa11y";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopResult } from "../../src/node/desktop-protocol";
import { DesktopDriver } from "../../src/main/desktop/driver";
import { inspectControls } from "../../src/main/desktop/controls";
import { permittedApp, sameView, sameWindow, type DesktopTarget } from "../../src/main/desktop/target";

const frame = { x: -380, y: 50, width: 320, height: 200 };

function element(name: string, y: number, role = "button") {
  const item = {
    name, role, pid: 781, raw: {}, enabled: true, visible: true, hiddenReason: null as string | null,
    bounds: { x: frame.x + 20, y: frame.y + y, width: 100, height: 24 } as typeof frame | null,
    editable: role === "text_field", password: false, value: "", stableId: null as string | null,
    description: "", placeholder: "", expanded: null as boolean | null,
    actions: role === "button" ? ["press"] : ["focus"], focusable: true, focused: false,
    children: vi.fn(async (): Promise<Element[]> => []),
    sameAs: vi.fn(async (other: unknown): Promise<boolean> => other === item),
    press: vi.fn(async () => undefined), focus: vi.fn(async () => undefined),
    scrollIntoView: vi.fn(async () => undefined), setValue: vi.fn(async (_value: string) => undefined),
    expand: vi.fn(async () => undefined), collapse: vi.fn(async () => undefined),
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
  const capture = vi.fn(async () => {
    const nodes: { element: Element; depth: number; errors: string[]; childrenTruncated: boolean }[] = [];
    const append = async (item: Element, depth: number): Promise<void> => {
      nodes.push({ element: item, depth, errors: [], childrenTruncated: false });
      for (const child of await item.children()) await append(child, depth + 1);
    };
    await append(root as unknown as Element, 0);
    return { nodes, truncated: { byTime: false }, vanished: 0 };
  });
  Object.assign(root, { capture });
  const target: DesktopTarget = { element: root as unknown as Element, pid: root.pid, id: 401, app: "Workshop", title: "Test", frame };
  const io = {
    current: vi.fn(async (): Promise<DesktopTarget | null> => target),
    confirm: vi.fn(async (_label: string) => true),
    pixels: vi.fn(async () => ({ width: 640, height: 400, pixels: Buffer.alloc(640 * 400 * 4, 255) })),
  };
  const driver = new DesktopDriver(io, target, { kind: "start", scope: "window", control, images, provider: "codex", fullAccess, initial: { kind: "observe" } });
  const observe = () => driver.perform({ kind: "observe" });
  return { driver, root, field, password, button, bottom, target, io, observe, children, capture };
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
  it("protects oversized editable values without exposing a write target", async () => {
    const { field, target } = fixture();
    field.value = "x".repeat(65_537);
    field.focused = true;
    const tree = await inspectControls(target, frame.width, frame.height, true, true);
    expect(tree.protectedFocus).toBe(true);
    expect(tree.protectedBounds).toContainEqual(field.bounds);
    expect(tree.controls.some(({ element }) => element.name === field.name)).toBe(false);
  });

  it.each([true, false])("protects editable fields that contain credentials even with generic labels (desktop=%s)", async (desktop) => {
    const { field, target } = fixture();
    field.value = "Bearer " + "x".repeat(24);
    field.focused = true;
    const tree = await inspectControls(target, frame.width, frame.height, true, desktop);
    expect(tree.protectedFocus).toBe(true);
    expect(tree.protectedBounds).toContainEqual(field.bounds);
    expect(tree.masks).toContainEqual(field.bounds);
    expect(tree.controls.some(({ element }) => element.name === field.name)).toBe(false);
    expect(JSON.stringify(tree.nodes)).not.toContain(field.value);
  });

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

  it("recognizes focus inside an active UIA group and refuses ambiguous or unrelated focus", async () => {
    const { driver, root, field, button, observe } = fixture();
    const group = element("", 0, "group");
    group.actions = [];
    group.focused = true;
    group.focusable = false;
    field.focused = true;
    root.children.mockResolvedValue([group, button] as unknown as Element[]);
    group.children.mockResolvedValue([field] as unknown as Element[]);
    const tab = async () => driver.perform({ kind: "keypress", key: "Tab", observationId: read(await observe()).observationId });
    expect((await tab()).ok).toBe(true);
    expect(button.focus).toHaveBeenCalledOnce();
    button.focused = true;
    expect(await tab()).toEqual({ ok: false, code: "target" });
    group.children.mockResolvedValue([]);
    expect(await tab()).toEqual({ ok: false, code: "target" });
    expect(button.focus).toHaveBeenCalledOnce();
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

  it("refuses incomplete captures and resamples transiently moving masks", async () => {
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
    expect(read(await moving.observe()).screenshot).toBe(true);
    expect(moving.io.pixels).toHaveBeenCalledTimes(2);
  });

  it.each(["truncated", "children", "error", "geometry"])("withholds pixels after a failed native read (%s)", async (reason) => {
    const { capture, io, observe } = fixture({ images: true });
    const result = await capture();
    if (reason === "truncated") result.truncated.byTime = true;
    if (reason === "children") result.nodes[1]!.childrenTruncated = true;
    if (reason === "error") result.nodes[1]!.errors.push("access denied");
    if (reason === "geometry") result.nodes[1]!.element.bounds!.x = NaN;
    capture.mockResolvedValue(result);
    expect(await observe()).toEqual({ ok: false, code: "incomplete" });
    expect(io.pixels).not.toHaveBeenCalled();
  });

  it("retries a disappearing control with a bounded structure-only read", async () => {
    const { capture, observe } = fixture();
    capture.mockResolvedValueOnce({ ...await capture(), vanished: 1 });
    expect((await observe()).ok).toBe(true);
    expect(capture).toHaveBeenLastCalledWith({ maxDepth: 40, maxNodes: 4096, timeout: 3000 });
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it.each(["APIKey", "Access Token", "OTP", "Card number", "Verification Code"])("does not expose %s or its children", async (name) => {
    const { field, observe } = fixture();
    field.stableId = name;
    field.children.mockResolvedValue([element("Private child", 24) as unknown as Element]);
    const state = read(await observe());
    expect(state.untrustedWindowContent.some((node) => node.action === "setValue")).toBe(false);
    expect(JSON.stringify(state)).not.toContain("Private child");
  });

  it.each(["Inertia", "Terminal", "1Password", "consent.exe", "Windows Security", "Keychain Access", "PowerShell"])("blocks %s", (app) => {
    expect(permittedApp(app, "Untitled")).toBe(false);
  });
});

describe("window ownership and uncertain outcomes", () => {
  it("binds by window identity and verifies the title and geometry for each action", async () => {
    const { target } = fixture();
    for (const patch of [{ id: 0 }, { pid: 782 }, { title: "Windows Security" }, { element: fixture().target.element }]) {
      expect(await sameWindow(target, { ...target, ...patch })).toBe(false);
    }
    expect(await sameWindow(target, null)).toBe(false);
    for (const patch of [{ title: "Other" }, { frame: { ...frame, width: 322 } }]) {
      expect(sameView(target, { ...target, ...patch })).toBe(false);
      expect(await sameWindow(target, { ...target, ...patch })).toBe(true);
    }
  });

  it("survives a changing clock, then verifies renamed and resized windows without replaying input", async () => {
    const { driver, observe, field, target, io, children } = fixture();
    const clock = element("12:00", 170, "static_text");
    clock.actions = [];
    children.push(clock);
    const before = read(await observe());
    expect(before.untrustedWindowContent[0]).toMatchObject({ label: "Name", redacted: true });
    clock.name = "12:01";
    field.setValue.mockImplementationOnce(async (value) => {
      field.value = value;
      io.current.mockResolvedValue({ ...target, title: "*Test", frame: { ...frame, height: 230 } });
    });
    const next = await driver.perform({ kind: "type", observationId: before.observationId, ref: "e1", text: "Ada" });
    expect(read(next)).toMatchObject({ valueMatched: true, height: 230 });
    expect(JSON.stringify(next)).not.toContain("Ada");
    expect(field.setValue).toHaveBeenCalledOnce();
    expect(read(await observe()).height).toBe(230);
  });

  it("does not act when an in-place navigation happened before dispatch", async () => {
    const { driver, observe, target, io, button } = fixture();
    const { observationId } = read(await observe());
    io.current.mockResolvedValue({ ...target, title: "Next document" });
    expect(await driver.perform({ kind: "click", observationId, ref: "e2" })).toEqual({ ok: false, code: "stale" });
    expect(button.press).not.toHaveBeenCalled();
    expect((await observe()).ok).toBe(true);
  });

  it("requires fresh verification when an animated form never settles, without repeating a click", async () => {
    const { driver, observe, button, field, io } = fixture({ images: true });
    const { observationId } = read(await observe());
    io.pixels.mockImplementation(async () => {
      field.bounds = { ...field.bounds!, y: field.bounds!.y + 1 };
      return { width: 640, height: 400, pixels: Buffer.alloc(640 * 400 * 4) };
    });
    const input = { kind: "click", observationId, ref: "e2" } as const;
    expect(await driver.perform(input)).toEqual({ ok: false, code: "unverified" });
    expect(await driver.perform(input)).toEqual({ ok: false, code: "stale" });
    expect(button.press).toHaveBeenCalledOnce();
    io.pixels.mockResolvedValue({ width: 640, height: 400, pixels: Buffer.alloc(640 * 400 * 4) });
    expect(read(await observe()).screenshot).toBe(true);
  });

  it("preserves the independent UIA name of an empty field while hiding unverified or mirrored names", async () => {
    const { field, observe } = fixture();
    Object.assign(field, { value: null, raw: { uia_name: "Name" } });
    expect(read(await observe()).untrustedWindowContent[0]?.label).toBe("Name");
    field.raw = {};
    expect(read(await observe()).untrustedWindowContent[0]?.label).toBeUndefined();
    field.value = "NAME";
    expect(read(await observe()).untrustedWindowContent[0]?.label).toBeUndefined();
  });

  it("recognizes fields by their accessible name without copying mirrored values or hidden secrets", async () => {
    const { children, observe, field, password, driver } = fixture();
    field.name = "My " + field.value;
    password.bounds = null;
    password.focused = true;
    const api = element("", 90, "text_field");
    api.placeholder = "Enter API key";
    const otp = element("", 90, "text_field");
    otp.description = "Verification code";
    children.push(api, otp, element("Email", 160, "text_field"));
    const state = read(await observe());
    expect(state.untrustedWindowContent.filter(({ action }) => action === "setValue").map(({ label }) => label)).toEqual([undefined, "Email"]);
    expect(JSON.stringify(state)).not.toContain(field.value);
    expect(await driver.perform({ kind: "keypress", key: "Tab", observationId: state.observationId })).toEqual({ ok: false, code: "target" });
  });

  it("resolves nested points by ancestry and activates expansion and collapse", async () => {
    const { driver, observe, children, button } = fixture();
    const group = element("Group", 110, "list");
    group.children.mockResolvedValue([button as unknown as Element]);
    button.actions = ["expand", "collapse"];
    button.expanded = false;
    button.expand.mockImplementationOnce(async () => { button.expanded = true; });
    children[2] = group;
    const point = { x: 30, y: 120 };
    const { observationId } = read(await observe());
    const expanded = read(await driver.perform({ kind: "click", observationId, point }));
    expect(expanded.untrustedWindowContent[2]).toMatchObject({ action: "collapse", expanded: true });
    await driver.perform({ kind: "click", observationId: expanded.observationId, point });
    expect(button.collapse).toHaveBeenCalledOnce();
    expect(group.focus).not.toHaveBeenCalled();
  });

  it("keeps the window scope from ever synthesizing desktop input", async () => {
    const { driver, observe, button, field } = fixture({ fullAccess: true });
    const point = { x: 28, y: 113 };
    for (const action of [
      { kind: "move", point }, { kind: "drag", start: point, end: point },
      { kind: "click", point, button: "right" }, { kind: "click", point, count: 2 },
      { kind: "scroll", point, dy: 1 }, { kind: "type", text: "Text" }, { kind: "keypress", key: "Meta+R" },
    ] as const) {
      expect(await driver.perform({ ...action, observationId: read(await observe()).observationId })).toEqual({ ok: false, code: "target" });
    }
    expect(button.press).not.toHaveBeenCalled();
    expect(field.setValue).not.toHaveBeenCalled();
  });

  it("reserves the result budget for controls after long static content", async () => {
    const { children, observe, bottom } = fixture();
    bottom.visible = true;
    bottom.actions = ["press", "scroll_into_view"];
    const line = element("Activity", 112, "static_text");
    line.actions = [];
    children.unshift(...Array.from({ length: 600 }, () => line));
    const state = read(await observe());
    expect(state).toMatchObject({ truncated: true });
    expect(state.untrustedWindowContent).toContainEqual(expect.objectContaining({ action: "scrollIntoView", ref: "e3" }));
    expect(state.untrustedWindowContent.length).toBeLessThanOrEqual(512);
  });

  it("keeps a safe session open after a stale handle or a guaranteed non-delivery", async () => {
    const { driver, observe, button } = fixture();
    button.sameAs.mockRejectedValueOnce(new Error("evicted"));
    const click = async () => driver.perform({ kind: "click", observationId: read(await observe()).observationId, ref: "e2" });
    expect(await click()).toEqual({ ok: false, code: "stale" });
    button.press.mockRejectedValueOnce(Object.assign(new Error("Unsupported"), { delivery: "not_delivered" }));
    expect(await click()).toEqual({ ok: false, code: "target" });
    expect((await observe()).ok).toBe(true);
    expect(button.press).toHaveBeenCalledOnce();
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
