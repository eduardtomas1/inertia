import type { BrowserWindow, Dialog, IpcMain, IpcMainInvokeEvent } from "electron";

import { DESKTOP_IPC } from "../shared/desktop-ipc.js";
import { PREVIEW_AGENT_INPUT_REFUSAL_CHANNEL } from "../shared/preview-agent-privacy-guard.js";
import { PREVIEW_PICKER_EVENT_CHANNEL } from "../shared/preview-picker-channel.js";
import type { BrowserEvidenceImage } from "../shared/browser-evidence.js";
import type { BrowserEvidenceImageInspectionHandle } from "./browser-evidence-image-approval.js";
import type { PreviewBroker } from "./preview-broker.js";
import { parsePreviewAppShortcutKeys, setPreviewAppShortcutKeys } from "./preview-keyboard.js";

type PreviewIpcBroker = Pick<
  PreviewBroker,
  | "reportInputRefusal"
  | "handlePickerEvent"
  | "connect"
  | "navigate"
  | "command"
  | "tab"
  | "setBounds"
  | "closeRequest"
  | "inspectEvidenceImage"
>;

interface PreviewIpcOptions {
  ipcMain: Pick<IpcMain, "handle" | "on">;
  assertTrusted(
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments?: number,
  ): void;
  broker: PreviewIpcBroker;
  ownerWindow(event: IpcMainInvokeEvent): BrowserWindow | null;
  dialog: Pick<Dialog, "showMessageBox">;
  showEvidenceImage(
    owner: BrowserWindow | null,
    image: BrowserEvidenceImage,
  ): Promise<BrowserEvidenceImageInspectionHandle | null>;
}

export function registerPreviewIpc(options: PreviewIpcOptions): void {
  const { ipcMain, assertTrusted, broker, dialog } = options;

  ipcMain.on(PREVIEW_AGENT_INPUT_REFUSAL_CHANNEL, (event, value) => {
    event.returnValue = broker.reportInputRefusal(event.sender, value);
  });
  ipcMain.on(PREVIEW_PICKER_EVENT_CHANNEL, (event, value) => {
    broker.handlePickerEvent(event.sender, value);
  });
  ipcMain.handle(DESKTOP_IPC.previewConnect, (event, ...args) => {
    assertTrusted(event, args.length, 1);
    return broker.connect(args[0]);
  });
  ipcMain.handle(DESKTOP_IPC.previewNavigate, async (event, ...args) => {
    assertTrusted(event, args.length, 1);
    return broker.navigate(args[0]);
  });
  ipcMain.handle(DESKTOP_IPC.previewCommand, async (event, ...args) => {
    assertTrusted(event, args.length, 1);
    return await broker.command(args[0]);
  });
  ipcMain.handle(DESKTOP_IPC.previewTab, async (event, ...args) => {
    assertTrusted(event, args.length, 1);
    return broker.tab(args[0]);
  });
  ipcMain.handle(DESKTOP_IPC.previewSetBounds, (event, ...args) => {
    assertTrusted(event, args.length, 1);
    return broker.setBounds(args[0]);
  });
  ipcMain.handle(DESKTOP_IPC.previewClose, (event, ...args) => {
    assertTrusted(event, args.length, 1);
    broker.closeRequest(args[0]);
  });
  ipcMain.handle(DESKTOP_IPC.previewInspectEvidenceImage, async (event, ...args) => {
    assertTrusted(event, args.length, 1);
    const owner = options.ownerWindow(event);
    return await broker.inspectEvidenceImage(args[0], async ({ fingerprint }) => {
      const confirmation = {
        type: "warning" as const,
        title: "Inspect local Browser capture?",
        message: "Inspect this local Browser capture?",
        detail: `Capture ${fingerprint.slice(0, 12)} may contain private information. It stays on this device and is never shared with the agent.`,
        buttons: ["Inspect capture", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const decision = owner
        ? await dialog.showMessageBox(owner, confirmation)
        : await dialog.showMessageBox(confirmation);
      return decision.response === 0;
    }, async (image) => await options.showEvidenceImage(owner, image));
  });
  ipcMain.handle(DESKTOP_IPC.syncAppShortcutKeys, (event, ...args) => {
    assertTrusted(event, args.length, 1);
    const keys = parsePreviewAppShortcutKeys(args[0]);
    if (!keys) throw new Error("Invalid app shortcut keys");
    setPreviewAppShortcutKeys(keys);
  });
}
