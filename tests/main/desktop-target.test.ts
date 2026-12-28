import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopWindows, foregroundTarget, permittedApp, selectTarget } from "../../src/main/desktop/target";
import { listWindows } from "../../src/main/desktop/windows";
import { accessibleTarget, activateWindow, screenWindows } from "../../src/main/desktop/screen-windows";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const native = vi.hoisted(() => ({
  App: { list: vi.fn(), byPid: vi.fn(), foreground: vi.fn() },
  windowsFrame: vi.fn(), matchMacWindow: vi.fn(), listMacWindows: vi.fn(),
}));

vi.mock("@crowecawcaw/xa11y", () => ({ default: { App: native.App } }));
vi.mock("../../src/main/desktop/windows", () => ({ windowsFrame: native.windowsFrame, listWindows: vi.fn() }));
vi.mock("../../src/main/snapshot-macos-window", () => ({
  matchMacWindow: native.matchMacWindow, listMacWindows: native.listMacWindows,
}));

const frame = { x: 30, y: 120, width: 800, height: 600 };

function fixture(name = "Editor") {
  const window = {
    name, bounds: frame, role: "window", active: true, visible: true, pid: 87, modal: false,
    raw: { native_window_handle: "0x70" }, activate: vi.fn(), restore: vi.fn(), sameAs: vi.fn(async () => true),
  };
  const app = { pid: 87, name: "Workshop", windows: vi.fn(async () => [window]) };
  native.App.byPid.mockResolvedValue(app);
  native.App.foreground.mockResolvedValue(app);
  native.windowsFrame.mockReturnValue(112);
  return { app, window };
}

beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "win32" });
  vi.resetAllMocks();
});

afterEach(() => {
  Object.defineProperty(process, "platform", platform);
  vi.useRealTimers();
});

describe("desktop window targeting", () => {
  it("deduplicates native windows on Windows without walking every app's accessibility tree", async () => {
    const row = { ...fixture().window, minimized: false, id: 22, title: "Test", bounds: frame, app: "Editor" };
    vi.mocked(listWindows).mockReturnValue([row, { ...row, id: 23 }, { ...row, pid: 23, app: "1Password" }]);
    expect(JSON.parse(await desktopWindows(65)).untrustedApps).toEqual([{ app: "Editor", pid: 87, active: true }]);
    expect(native.App.list).not.toHaveBeenCalled();
  });

  it("only lists eligible processes and fetches titles for a specific pid", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    const { app } = fixture("Workshop\u202e Test");
    native.App.list.mockResolvedValue([
      app, { pid: 65, name: "Shell" }, { pid: 10, name: "1Password" }, { pid: 12, name: "WindowsTerminal.exe" },
    ]);
    const result = JSON.parse(await desktopWindows(65));
    expect(result.untrustedApps).toEqual([{ app: "Workshop", pid: 87 }]);
    expect(app.windows).not.toHaveBeenCalled();
    expect(JSON.parse(await desktopWindows(65, app.pid)).untrustedWindows).toEqual([{ title: "Workshop  Test", active: true }]);
    expect(JSON.parse(await desktopWindows(65, 65)).untrustedWindows).toEqual([]);
  });

  it("selects the exact displayed name, rejecting identical long prefixes and modal windows", async () => {
    const { app, window } = fixture("A".repeat(230));
    const title = JSON.parse(await desktopWindows(65, app.pid)).untrustedWindows[0].title;
    expect(title).toHaveLength(200);
    expect(await selectTarget(65, true, { pid: 87, title })).toMatchObject({ id: 112 });
    app.windows.mockResolvedValueOnce([window, { ...window, name: window.name + "2" }]);
    expect(await selectTarget(65, true, { pid: 87, title })).toBeNull();
    window.modal = true;
    expect(await foregroundTarget(65)).toBeNull();
  });

  it("waits for activation without ever activating a background window on a view grant", async () => {
    vi.useFakeTimers();
    const { app, window } = fixture();
    window.active = false;
    expect(await selectTarget(65, false, { pid: app.pid })).toBeNull();
    expect(window.activate).not.toHaveBeenCalled();
    window.activate.mockImplementation(() => { setTimeout(() => { window.active = true; }, 135); });
    const selecting = selectTarget(65, true, { pid: app.pid });
    await vi.advanceTimersByTimeAsync(200);
    expect(await selecting).toMatchObject({ pid: app.pid, id: 112 });
    expect(window.activate).toHaveBeenCalledOnce();
  });

  it("fails safely if activation is refused, the pid changes, or the native handle cannot be verified", async () => {
    vi.useFakeTimers();
    const { app, window } = fixture();
    window.active = false;
    const selecting = selectTarget(65, true, { pid: app.pid });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await selecting).toBeNull();
    expect(window.activate).toHaveBeenCalledOnce();
    window.active = true;
    native.windowsFrame.mockReturnValueOnce(null);
    expect(await foregroundTarget(65)).toBeNull();
    app.pid++;
    expect(await foregroundTarget(65)).toBeNull();
  });

  it("requires a unique matching macOS window and rejects the Inertia process", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    const { app } = fixture();
    native.matchMacWindow.mockReturnValueOnce(null).mockReturnValueOnce({ id: 555, bounds: frame });
    expect(await foregroundTarget(app.pid)).toBeNull();
    expect(await foregroundTarget(65)).toBeNull();
    expect(await foregroundTarget(65)).toMatchObject({ pid: app.pid, id: 555, frame });
    expect(native.windowsFrame).not.toHaveBeenCalled();
  });

  it("supports macOS floating panels and modal windows while masking other protected surfaces", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    const { app, window } = fixture("Review");
    window.modal = true;
    const modal = { pid: app.pid, layer: 8, app: app.name, title: "Review", bounds: frame, id: 8 };
    native.listMacWindows.mockReturnValue([
      modal, { ...modal, pid: 44, id: 9, app: "Inertia" }, { ...modal, pid: 72, id: 10, app: "Passwords" },
      { ...modal, layer: 0, id: 91 },
    ]);
    native.matchMacWindow.mockReturnValue(modal);
    const windows = await screenWindows(44);
    expect(windows.map(({ active, blocked }) => [active, blocked])).toEqual([[true, false], [false, true], [false, true], [false, false]]);
    expect(await accessibleTarget(windows[0]!)).toMatchObject({ element: window, title: "Review", id: 8 });
    expect(await accessibleTarget(windows[1]!)).toBeNull();
    expect(await accessibleTarget(windows[2]!)).toBeNull();
    expect(native.App.byPid).toHaveBeenCalledOnce();
    app.windows.mockResolvedValue([window, { ...window }]);
    expect(await accessibleTarget(windows[0]!)).toBeNull();
    app.name = "1Password";
    await expect(accessibleTarget(windows[0]!)).rejects.toThrow("protected");
    const missing = Object.assign(new Error(), { name: "SelectorNotMatchedError" });
    native.App.byPid.mockRejectedValueOnce(missing);
    expect(await accessibleTarget(windows[0]!)).toBeNull();
    native.App.foreground.mockRejectedValueOnce(missing);
    expect((await screenWindows(44)).some((surface) => surface.active)).toBe(false);
  });

  it("won’t activate a replaced or cancelled desktop target", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    const { app, window } = fixture("New document");
    const inactive = { id: 8, pid: app.pid, app: app.name, title: window.name, bounds: frame, active: false, blocked: false, minimized: false };
    native.matchMacWindow.mockReturnValue({ ...inactive, layer: 0 });
    expect(await activateWindow(inactive, async () => [{ ...inactive, id: 12 }], () => false)).toBeNull();
    expect(await activateWindow(inactive, async () => [inactive], () => true)).toBeNull();
    expect(window.activate).not.toHaveBeenCalled();
    vi.useFakeTimers();
    const activated = activateWindow(inactive, async () => [{ ...inactive, active: true }], () => false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await activated).toEqual([{ ...inactive, active: true }]);
    expect(window.activate).toHaveBeenCalledOnce();
    const minimized = { ...inactive, minimized: true };
    const list = vi.fn().mockResolvedValueOnce([minimized]).mockResolvedValue([{ ...inactive, active: true }]);
    const restored = activateWindow(minimized, list, () => false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await restored).toEqual([{ ...inactive, active: true }]);
    expect(window.restore).toHaveBeenCalledOnce();
  });

  it("keeps credential-shaped titles and sensitive applications out of discovery", () => {
    for (const app of ["mmc.exe", "sechealthui", "OpenConsole", "ApplicationFrameHost.exe", "Proton Pass", "wezterm-gui"]) {
      expect(permittedApp(app, "Untitled")).toBe(false);
    }
    for (const title of ["Tools - 1Password", "Administrator: Command Prompt", "Bearer " + "x".repeat(18), "sk-" + "x".repeat(24)]) {
      expect(permittedApp("Workshop", title)).toBe(false);
    }
    for (const title of ["Consent form", "api_integration_test.py - app - Visual Studio Code", "token-refresh-handler.ts - Cursor", "https://docs.example.com/api-documentation"]) {
      expect(permittedApp("Workshop", title)).toBe(true);
    }
    expect(permittedApp("Terminal", "Shell", true)).toBe(true);
    expect(permittedApp("System Settings", "Display", true)).toBe(true);
    expect(permittedApp("Consent.exe", "", true)).toBe(false);
    expect(permittedApp("SecurityAgent", "", true)).toBe(false);
  });
});
