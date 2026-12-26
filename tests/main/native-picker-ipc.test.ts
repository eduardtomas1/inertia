import type { BrowserWindow, IpcMainInvokeEvent, OpenDialogOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { registerNativePickerIpc } from "../../src/main/native-picker-ipc";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const event = {} as IpcMainInvokeEvent;
const window = {} as BrowserWindow;

function register(options: {
  window?: BrowserWindow | null;
  platform?: NodeJS.Platform;
  result?: { canceled: boolean; filePaths: string[] };
} = {}) {
  const handlers = new Map<string, Handler>();
  const assertTrusted = vi.fn();
  const showOpenDialog = vi.fn(async (_owner: BrowserWindow, _options: OpenDialogOptions) => (
    options.result ?? { canceled: false, filePaths: ["/chosen/path"] }
  ));
  registerNativePickerIpc({
    ipcMain: { handle: (name: string, handler: Handler) => { handlers.set(name, handler); } },
    assertTrusted,
    window: () => options.window === undefined ? window : options.window,
    dialog: { showOpenDialog } as never,
    homeDirectory: () => "/home/person",
    platform: options.platform ?? "linux",
  });
  return {
    assertTrusted,
    showOpenDialog,
    selectDirectory: () => handlers.get(DESKTOP_IPC.selectDirectory)!(event),
    selectCodexExecutable: () => handlers.get(DESKTOP_IPC.selectCodexExecutable)!(event),
  };
}

describe("native picker IPC", () => {
  it("returns the chosen workspace directory", async () => {
    const ipc = register();

    await expect(ipc.selectDirectory()).resolves.toBe("/chosen/path");

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 0);
    expect(ipc.showOpenDialog).toHaveBeenCalledWith(window, {
      title: "Choose a workspace",
      defaultPath: "/home/person",
      buttonLabel: "Choose workspace",
      properties: ["openDirectory"],
    });
  });

  it("returns null when the picker is cancelled or no window exists", async () => {
    await expect(register({ result: { canceled: true, filePaths: [] } }).selectDirectory())
      .resolves.toBeNull();
    await expect(register({ result: { canceled: false, filePaths: [] } }).selectCodexExecutable())
      .resolves.toBeNull();

    const windowless = register({ window: null });
    await expect(windowless.selectDirectory()).resolves.toBeNull();
    await expect(windowless.selectCodexExecutable()).resolves.toBeNull();
    expect(windowless.showOpenDialog).not.toHaveBeenCalled();
  });

  it("filters the Codex picker to launchable files on Windows only", async () => {
    const windows = register({ platform: "win32" });
    await windows.selectCodexExecutable();
    expect(windows.showOpenDialog.mock.calls[0]![1]).toEqual({
      title: "Choose the Codex executable",
      defaultPath: "/home/person",
      buttonLabel: "Use Codex executable",
      filters: [{ name: "Codex executables", extensions: ["exe", "cmd", "bat", "com"] }],
      properties: ["openFile"],
    });

    const mac = register({ platform: "darwin" });
    await mac.selectCodexExecutable();
    expect(mac.showOpenDialog.mock.calls[0]![1]).toEqual({
      title: "Choose the Codex executable",
      defaultPath: "/home/person",
      buttonLabel: "Use Codex executable",
      properties: ["openFile"],
    });
  });
});
