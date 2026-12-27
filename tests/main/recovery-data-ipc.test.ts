import { join } from "node:path";

import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

import { registerRecoveryDataIpc } from "../../src/main/recovery-data-ipc";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const event = {} as IpcMainInvokeEvent;
const window = {} as BrowserWindow;

function register(options: { available?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const assertTrusted = vi.fn();
  const showSaveDialog = vi.fn();
  const showOpenDialog = vi.fn();
  const runtime = {
    exportRecoveryData: vi.fn(async (_path: string, exportOptions?: { includeAttachments?: boolean }) => ({
      includeAttachments: exportOptions?.includeAttachments === true,
      attachments: 3,
      missingAttachments: 0,
    })),
    databaseRecovery: vi.fn(),
  };
  registerRecoveryDataIpc({
    ipcMain: { handle: (name: string, handler: Handler) => { handlers.set(name, handler); } },
    assertTrusted,
    window: () => options.available === false ? null : window,
    runtime: () => options.available === false ? null : runtime as never,
    dialog: { showSaveDialog, showOpenDialog } as never,
    documentsDirectory: () => "/documents",
  });
  return {
    assertTrusted,
    showSaveDialog,
    showOpenDialog,
    runtime,
    exportData: (...args: unknown[]) => handlers.get(DESKTOP_IPC.exportRecoveryData)!(event, ...args),
    importData: (...args: unknown[]) => handlers.get(DESKTOP_IPC.importRecoveryData)!(event, ...args),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("recovery data IPC", () => {
  it("exports a dated recovery file to the chosen path", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-04T10:00:00.000Z"));
    const ipc = register();
    ipc.showSaveDialog.mockResolvedValue({ canceled: false, filePath: "/out/recovery.json" });

    await expect(ipc.exportData()).resolves.toEqual({
      status: "exported",
      summary: { includeAttachments: false, attachments: 3, missingAttachments: 0 },
    });

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 0, 0);
    expect(ipc.showSaveDialog).toHaveBeenCalledWith(window, {
      title: "Export Inertia recovery data",
      defaultPath: join("/documents", "Inertia recovery 2026-03-04.json"),
      buttonLabel: "Export recovery file",
      filters: [{ name: "JSON", extensions: ["json"] }],
      properties: ["createDirectory", "showOverwriteConfirmation"],
    });
    expect(ipc.runtime.exportRecoveryData).toHaveBeenCalledWith(
      "/out/recovery.json",
      { includeAttachments: false },
    );
  });

  it("offers a bundle when attachments are requested", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-04T10:00:00.000Z"));
    const ipc = register();
    ipc.showSaveDialog.mockResolvedValue({ canceled: false, filePath: "/out/recovery.tar" });

    await ipc.exportData({ includeAttachments: true });

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
    expect(ipc.showSaveDialog.mock.calls[0]![1]).toMatchObject({
      title: "Export Inertia recovery bundle",
      defaultPath: join("/documents", "Inertia recovery 2026-03-04.tar"),
      filters: [{ name: "Inertia recovery bundle", extensions: ["tar"] }],
    });
    expect(ipc.runtime.exportRecoveryData).toHaveBeenCalledWith(
      "/out/recovery.tar",
      { includeAttachments: true },
    );
  });

  it("rejects malformed export options and extra arguments", async () => {
    const ipc = register();

    await expect(ipc.exportData({ includeAttachments: "yes" }))
      .rejects.toThrow("Invalid recovery export request.");
    ipc.assertTrusted.mockImplementationOnce(() => {
      throw new Error("Rejected untrusted renderer request");
    });
    await expect(ipc.exportData({}, {})).rejects.toThrow("Rejected untrusted renderer request");
    expect(ipc.assertTrusted).toHaveBeenLastCalledWith(event, 2, 0);
    expect(ipc.showSaveDialog).not.toHaveBeenCalled();
  });

  it("reports a cancelled export without touching the runtime", async () => {
    const ipc = register();
    ipc.showSaveDialog.mockResolvedValue({ canceled: true, filePath: "" });

    await expect(ipc.exportData()).resolves.toEqual({ status: "cancelled" });
    expect(ipc.runtime.exportRecoveryData).not.toHaveBeenCalled();
  });

  it("imports the chosen file into the authorized folder", async () => {
    const ipc = register();
    const summary = { projects: 2 };
    ipc.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: ["/in/recovery.tar"] })
      .mockResolvedValueOnce({ canceled: false, filePaths: ["/recovered"] });
    ipc.runtime.databaseRecovery.mockResolvedValue(summary);

    await expect(ipc.importData()).resolves.toEqual({ status: "imported", summary });

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 0);
    expect(ipc.showOpenDialog.mock.calls[0]![1]).toMatchObject({
      title: "Import Inertia recovery data",
      defaultPath: "/documents",
      properties: ["openFile"],
    });
    expect(ipc.showOpenDialog.mock.calls[1]![1]).toEqual({
      title: "Choose a folder for recovered projects",
      defaultPath: "/documents",
      buttonLabel: "Authorize recovery folder",
      properties: ["openDirectory", "createDirectory"],
    });
    expect(ipc.runtime.databaseRecovery).toHaveBeenCalledWith("import", "/in/recovery.tar", "/recovered");
  });

  it("stops the import when either picker is cancelled", async () => {
    const withoutFile = register();
    withoutFile.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(withoutFile.importData()).resolves.toEqual({ status: "cancelled" });
    expect(withoutFile.showOpenDialog).toHaveBeenCalledOnce();

    const withoutFolder = register();
    withoutFolder.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: ["/in/recovery.json"] })
      .mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(withoutFolder.importData()).resolves.toEqual({ status: "cancelled" });
    expect(withoutFolder.runtime.databaseRecovery).not.toHaveBeenCalled();
  });

  it("fails an import that returns no summary", async () => {
    const ipc = register();
    ipc.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: ["/in/recovery.json"] })
      .mockResolvedValueOnce({ canceled: false, filePaths: ["/recovered"] });
    ipc.runtime.databaseRecovery.mockResolvedValue(null);

    await expect(ipc.importData()).rejects.toThrow("The recovery import returned no summary.");
  });

  it("is unavailable without a window or a runtime", async () => {
    const ipc = register({ available: false });

    await expect(ipc.exportData()).rejects.toThrow("Database recovery export is unavailable.");
    await expect(ipc.importData()).rejects.toThrow("Database recovery import is unavailable.");
  });
});
