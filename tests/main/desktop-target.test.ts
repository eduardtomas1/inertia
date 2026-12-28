import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopWindows, foregroundTarget, permittedApp, selectTarget } from "../../src/main/desktop/target";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const native = vi.hoisted(() => ({
  App: { list: vi.fn(), byPid: vi.fn(), foreground: vi.fn() },
  windowsFrame: vi.fn(), matchMacWindow: vi.fn(), listMacWindows: vi.fn(),
}));

vi.mock("@crowecawcaw/xa11y", () => ({ default: { App: native.App } }));
vi.mock("../../src/main/desktop/windows", () => ({ windowsFrame: native.windowsFrame }));
vi.mock("../../src/main/snapshot-macos-window", () => ({
  matchMacWindow: native.matchMacWindow, listMacWindows: native.listMacWindows,
}));

const frame = { x: 30, y: 120, width: 800, height: 600 };

function fixture(name = "Editor") {
  const window = {
    name, bounds: frame, role: "window", active: true, visible: true, pid: 87, modal: false,
    raw: { native_window_handle: "0x70" }, activate: vi.fn(), sameAs: vi.fn(async () => true),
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
  it("only lists eligible processes and fetches titles for a specific pid", async () => {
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

  it("keeps credential-shaped titles and sensitive applications out of discovery", () => {
    for (const app of ["mmc.exe", "sechealthui", "OpenConsole", "ApplicationFrameHost.exe", "Proton Pass", "wezterm-gui"]) {
      expect(permittedApp(app, "Untitled")).toBe(false);
    }
    for (const title of ["Tools - 1Password", "Administrator: Command Prompt", "Bearer " + "x".repeat(18)]) {
      expect(permittedApp("Workshop", title)).toBe(false);
    }
    expect(permittedApp("Workshop", "Consent form")).toBe(true);
  });
});
