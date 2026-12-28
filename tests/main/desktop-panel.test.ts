import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopPanel } from "../../src/main/desktop/panel";

const native = vi.hoisted(() => ({
  configure: vi.fn(), loadURL: vi.fn(async (_url: string) => {}), show: vi.fn(), protect: vi.fn(), workspaces: vi.fn(),
  bounds: vi.fn(() => ({ x: 90, y: 120, width: 408, height: 140 })), resize: vi.fn(),
  register: vi.fn((_key: string, _accept: () => void) => true), unregister: vi.fn(),
  open: vi.fn(), intercept: vi.fn(), accept: vi.fn(), stop: vi.fn(),
}));
const contents = Object.assign(new EventEmitter(), {
  session: Object.assign(new EventEmitter(), {
    webRequest: { onBeforeRequest: native.intercept }, setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(),
  }),
  setWindowOpenHandler: native.open,
});
vi.mock("electron", async () => ({
  nativeTheme: { shouldUseDarkColors: true },
  globalShortcut: { register: native.register, unregister: native.unregister },
  screen: {
    getCursorScreenPoint: vi.fn(),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }),
  },
  BrowserWindow: class extends (await import("node:events")).EventEmitter {
    constructor(options: unknown) { super(); native.configure(options); }
    webContents = contents;
    setContentProtection = native.protect;
    loadURL = native.loadURL;
    getBounds = native.bounds;
    setBounds = native.resize;
    setVisibleOnAllWorkspaces = native.workspaces;
    private shown = false;
    isVisible() { return this.shown; }
    showInactive() { this.shown = true; native.show(); }
    isDestroyed = () => false;
    destroy() { this.emit("closed"); }
  },
}));

const state = { kind: "choose", app: "Workshop", title: "Test", token: randomUUID() } as const;

function panel(scope: "desktop" | "window" = "window") {
  return new DesktopPanel({
    kind: "start", scope, control: true, images: true, fullAccess: false, provider: "opencode", initial: { kind: "observe" },
  }, native.accept, native.stop);
}

function navigate(url: string) {
  const preventDefault = vi.fn();
  contents.emit("will-navigate", { preventDefault }, url);
  expect(preventDefault).toHaveBeenCalledOnce();
}

afterEach(() => {
  vi.unstubAllGlobals();
  contents.removeAllListeners();
  vi.clearAllMocks();
});

describe("desktop sharing panel", () => {
  it("keeps Stop available on macOS full-screen spaces without repeatedly showing the panel", async () => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "darwin" } }));
    const window = panel("desktop");
    const visible = { ...state, kind: "sharing", token: null } as const;
    await window.show(visible);
    await window.show({ ...state, kind: "confirm", label: "Press Enter" });
    await window.show({ ...visible, title: "Another app" });
    expect(native.workspaces).toHaveBeenCalledExactlyOnceWith(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    expect(native.show).toHaveBeenCalledOnce();
    window.close();
  });

  it("keeps whole-desktop reach prominent, moves to reveal content and hides protected titles", async () => {
    const window = panel("desktop");
    await window.show({ ...state, kind: "sharing", token: null, hidden: true });
    const live = decodeURIComponent(native.loadURL.mock.calls[0]![0]);
    expect(live).toContain("OpenCode is using your desktop");
    expect(live).toContain("Protected window hidden from OpenCode");
    expect(live).not.toContain("Or switch windows.");
    expect(native.resize).toHaveBeenLastCalledWith({ x: 90, y: 120, width: 408, height: 88 });
    window.move("left");
    expect(native.resize).toHaveBeenLastCalledWith(expect.objectContaining({ x: 16 }));
    window.move("right");
    expect(native.resize).toHaveBeenLastCalledWith(expect.objectContaining({ x: 600 }));
    native.bounds.mockReturnValueOnce({ x: 270, y: 48, width: 320, height: 160 });
    await window.show({ ...state, kind: "sharing", token: null });
    expect(native.resize).toHaveBeenLastCalledWith(expect.objectContaining({ width: 320, height: 108 }));
    window.close();
  });

  it("shows all proposed text in a scrollable area and escapes markup and direction overrides", async () => {
    const window = panel("desktop");
    await window.show({ ...state, kind: "confirm", label: "Type 1000 characters", text: "A".repeat(994) + "\u202e<end>" });
    const html = decodeURIComponent(native.loadURL.mock.calls[0]![0]);
    expect(html).toContain("<h1>OpenCode wants to type 1000 characters</h1>");
    expect(html).toContain('class="typed"');
    expect(html).toContain("A".repeat(994) + "\\u{202e}&lt;end&gt;");
    expect(native.resize).toHaveBeenLastCalledWith(expect.objectContaining({ height: 300 }));
    window.close();
  });

  it("keeps the window identity separate from instructions and the stop control on screen after dragging", async () => {
    const window = panel();
    await window.show({ ...state, kind: "sharing", token: null });
    const live = decodeURIComponent(native.loadURL.mock.calls[0]![0]);
    expect(live).toContain("Sharing with OpenCode");
    expect(live).toContain('<p role="status" title="Test"><bdi>Test</bdi></p>');
    expect(native.resize).not.toHaveBeenCalled();
    await window.show(state);
    expect(native.resize).toHaveBeenLastCalledWith({ x: 90, y: 120, width: 408, height: 160 });
    native.bounds.mockReturnValueOnce({ x: 715, y: 615, width: 408, height: 140 });
    await window.show({ ...state, kind: "confirm", label: "Submit my workshop registration" });
    expect(native.resize).toHaveBeenLastCalledWith({ x: 616, y: 588, width: 408, height: 180 });
    const prompt = decodeURIComponent(native.loadURL.mock.calls[2]![0]);
    expect(prompt).toContain("<h1>Allow OpenCode to activate this control?</h1>");
    expect(prompt).toContain("<bdi>Submit my workshop registration</bdi>");
    window.close();
  });

  it("isolates untrusted labels, blocks web navigation and only accepts a shown token once", async () => {
    const window = panel();
    await window.show({ ...state, title: '<script>bad()</script>"\u202e\ud800' });
    expect(native.configure).toHaveBeenCalledWith(expect.objectContaining({
      focusable: false, alwaysOnTop: true, webPreferences: expect.objectContaining({
        sandbox: true, javascript: false, nodeIntegration: false, devTools: false, contextIsolation: true,
      }),
    }));
    expect(native.protect).toHaveBeenCalledWith(true);
    const html = decodeURIComponent(native.loadURL.mock.calls[0]![0]);
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;&quot;");
    expect(html).not.toContain("<script>");
    expect(native.open.mock.calls[0]![0]()).toEqual({ action: "deny" });
    const cancel = vi.fn();
    native.intercept.mock.calls[0]![0]({ url: "https://example.test/" }, cancel);
    expect(cancel).toHaveBeenCalledWith({ cancel: true });
    navigate("https://example.test/share/" + state.token);
    navigate("https://inertia.invalid/share/" + randomUUID());
    expect(native.accept).not.toHaveBeenCalled();
    navigate("https://inertia.invalid/share/" + state.token);
    navigate("https://inertia.invalid/share/" + state.token);
    expect(native.accept).toHaveBeenCalledExactlyOnceWith(state.token);
    expect(native.unregister).toHaveBeenCalledExactlyOnceWith("Control+Shift+Y");
    navigate("https://inertia.invalid/stop");
    window.close();
    expect(native.stop).toHaveBeenCalledOnce();
  });

  it("ignores stale loads and premature keypresses without losing the current shortcut", async () => {
    const window = panel();
    let finish!: () => void;
    native.loadURL.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const first = window.show(state);
    const approve = native.register.mock.calls[0]![1];
    approve();
    expect(native.accept).not.toHaveBeenCalled();
    expect(native.unregister).not.toHaveBeenCalled();
    const token = randomUUID();
    await window.show({ ...state, kind: "confirm", label: "Submit", token });
    finish();
    await first;
    expect(native.show).toHaveBeenCalledOnce();
    navigate("https://inertia.invalid/share/" + state.token);
    approve();
    window.close();
    approve();
    expect(native.accept).toHaveBeenCalledExactlyOnceWith(token);
    expect(native.unregister).toHaveBeenCalledOnce();
    expect(native.stop).not.toHaveBeenCalled();
  });

  it("cancels display and releases the shortcut when closing during navigation", async () => {
    const window = panel();
    const pending = window.show(state);
    window.close();
    await pending;
    expect(native.show).not.toHaveBeenCalled();
    expect(native.unregister).toHaveBeenCalledOnce();
    expect(native.accept).not.toHaveBeenCalled();
  });
});
