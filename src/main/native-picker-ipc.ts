import type { BrowserWindow, Dialog, IpcMain, IpcMainInvokeEvent } from "electron";

import { DESKTOP_IPC } from "../shared/desktop-ipc.js";

interface NativePickerIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  assertTrusted(
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments?: number,
  ): void;
  window(): BrowserWindow | null;
  dialog: Pick<Dialog, "showOpenDialog">;
  homeDirectory(): string;
  platform: NodeJS.Platform;
}

export function registerNativePickerIpc(options: NativePickerIpcOptions): void {
  const { ipcMain, assertTrusted, dialog } = options;

  ipcMain.handle(DESKTOP_IPC.selectDirectory, async (event, ...args) => {
    assertTrusted(event, args.length);
    const window = options.window();
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: "Choose a workspace",
      defaultPath: options.homeDirectory(),
      buttonLabel: "Choose workspace",
      properties: ["openDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(DESKTOP_IPC.selectCodexExecutable, async (event, ...args) => {
    assertTrusted(event, args.length);
    const window = options.window();
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: "Choose the Codex executable",
      defaultPath: options.homeDirectory(),
      buttonLabel: "Use Codex executable",
      ...(options.platform === "win32"
        ? { filters: [{ name: "Codex executables", extensions: ["exe", "cmd", "bat", "com"] }] }
        : {}),
      properties: ["openFile"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
}
