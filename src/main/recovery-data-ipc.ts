import { join } from "node:path";

import type { BrowserWindow, Dialog, IpcMain, IpcMainInvokeEvent } from "electron";

import { parseDatabaseRecoveryExportOptions } from "../shared/desktop.js";
import { DESKTOP_IPC } from "../shared/desktop-ipc.js";
import type { RuntimeSupervisor } from "./runtime-supervisor.js";

interface RecoveryDataIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  assertTrusted(
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments?: number,
  ): void;
  window(): BrowserWindow | null;
  runtime(): Pick<RuntimeSupervisor, "exportRecoveryData" | "databaseRecovery"> | null;
  dialog: Pick<Dialog, "showSaveDialog" | "showOpenDialog">;
  documentsDirectory(): string;
}

export function registerRecoveryDataIpc(options: RecoveryDataIpcOptions): void {
  const { ipcMain, assertTrusted, dialog } = options;

  ipcMain.handle(DESKTOP_IPC.exportRecoveryData, async (event, ...args) => {
    assertTrusted(event, args.length, args.length <= 1 ? args.length : 0);
    const window = options.window();
    const runtime = options.runtime();
    if (!window || !runtime) {
      throw new Error("Database recovery export is unavailable.");
    }
    const exportOptions = parseDatabaseRecoveryExportOptions(args[0]);
    if (!exportOptions) {
      throw new Error("Invalid recovery export request.");
    }
    const includeAttachments = exportOptions.includeAttachments === true;
    const timestamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(window, includeAttachments
      ? {
          title: "Export Inertia recovery bundle",
          defaultPath: join(options.documentsDirectory(), `Inertia recovery ${timestamp}.tar`),
          buttonLabel: "Export recovery bundle",
          filters: [{ name: "Inertia recovery bundle", extensions: ["tar"] }],
          properties: ["createDirectory", "showOverwriteConfirmation"],
        }
      : {
          title: "Export Inertia recovery data",
          defaultPath: join(options.documentsDirectory(), `Inertia recovery ${timestamp}.json`),
          buttonLabel: "Export recovery file",
          filters: [{ name: "JSON", extensions: ["json"] }],
          properties: ["createDirectory", "showOverwriteConfirmation"],
        });
    if (result.canceled || !result.filePath) return { status: "cancelled" };
    const summary = await runtime.exportRecoveryData(result.filePath, { includeAttachments });
    return { status: "exported", summary };
  });

  ipcMain.handle(DESKTOP_IPC.importRecoveryData, async (event, ...args) => {
    assertTrusted(event, args.length);
    const window = options.window();
    const runtime = options.runtime();
    if (!window || !runtime) {
      throw new Error("Database recovery import is unavailable.");
    }
    const result = await dialog.showOpenDialog(window, {
      title: "Import Inertia recovery data",
      defaultPath: options.documentsDirectory(),
      buttonLabel: "Import recovery file",
      filters: [
        { name: "Inertia recovery files", extensions: ["json", "tar"] },
        { name: "JSON", extensions: ["json"] },
        { name: "Inertia recovery bundle", extensions: ["tar"] },
      ],
      properties: ["openFile"],
    });
    const path = result.canceled ? undefined : result.filePaths[0];
    if (!path) return { status: "cancelled" };
    const destination = await dialog.showOpenDialog(window, {
      title: "Choose a folder for recovered projects",
      defaultPath: options.documentsDirectory(),
      buttonLabel: "Authorize recovery folder",
      properties: ["openDirectory", "createDirectory"],
    });
    const targetDirectory = destination.canceled
      ? undefined
      : destination.filePaths[0];
    if (!targetDirectory) return { status: "cancelled" };
    const summary = await runtime.databaseRecovery(
      "import",
      path,
      targetDirectory,
    );
    if (!summary) throw new Error("The recovery import returned no summary.");
    return { status: "imported", summary };
  });
}
