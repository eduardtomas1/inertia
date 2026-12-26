import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";

import { registerPreviewIpc } from "../../src/main/preview-ipc";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";
import { PREVIEW_AGENT_INPUT_REFUSAL_CHANNEL } from "../../src/shared/preview-agent-privacy-guard";
import { PREVIEW_PICKER_EVENT_CHANNEL } from "../../src/shared/preview-picker-channel";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type Listener = (event: IpcMainEvent, ...args: unknown[]) => void;

const event = {} as IpcMainInvokeEvent;
const owner = {} as BrowserWindow;

function register(options: { owner?: BrowserWindow | null; approve?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const listeners = new Map<string, Listener>();
  const order: string[] = [];
  const assertTrusted = vi.fn(() => { order.push("trust"); });
  const forward = (name: string, value: unknown) => vi.fn((..._args: unknown[]) => {
    order.push(name);
    return value;
  });
  const broker = {
    reportInputRefusal: forward("reportInputRefusal", true),
    handlePickerEvent: forward("handlePickerEvent", undefined),
    connect: forward("connect", "connected"),
    navigate: forward("navigate", "navigated"),
    command: forward("command", "commanded"),
    tab: forward("tab", "tabbed"),
    setBounds: forward("setBounds", true),
    closeRequest: forward("closeRequest", undefined),
    inspectEvidenceImage: vi.fn(async (
      _value: unknown,
      requestApproval: (request: { evidenceId: string; fingerprint: string }) => Promise<boolean>,
      inspect: (image: { mimeType: string; data: string }) => Promise<unknown>,
    ) => {
      const approved = await requestApproval({ evidenceId: "evidence", fingerprint: "0123456789abcdef" });
      if (approved) await inspect({ mimeType: "image/png", data: "" });
      return approved;
    }),
  };
  const showMessageBox = vi.fn(async (..._args: unknown[]) => ({ response: options.approve === false ? 1 : 0 }));
  const showEvidenceImage = vi.fn(async () => null);
  registerPreviewIpc({
    ipcMain: {
      handle: (name: string, handler: Handler) => { handlers.set(name, handler); },
      on: (name: string, listener: Listener) => { listeners.set(name, listener); },
    } as never,
    assertTrusted,
    broker: broker as never,
    ownerWindow: () => options.owner === undefined ? owner : options.owner,
    dialog: { showMessageBox } as never,
    showEvidenceImage,
  });
  return {
    assertTrusted,
    broker,
    order,
    listeners,
    showMessageBox,
    showEvidenceImage,
    invoke: (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args),
  };
}

describe("preview IPC", () => {
  it.each([
    [DESKTOP_IPC.previewConnect, "connect", "connected"],
    [DESKTOP_IPC.previewNavigate, "navigate", "navigated"],
    [DESKTOP_IPC.previewCommand, "command", "commanded"],
    [DESKTOP_IPC.previewTab, "tab", "tabbed"],
    [DESKTOP_IPC.previewSetBounds, "setBounds", true],
    [DESKTOP_IPC.previewClose, "closeRequest", undefined],
  ] as const)("checks trust before %s reaches the broker", async (channel, method, result) => {
    const ipc = register();
    const request = { ownerId: "primary" };

    await expect(Promise.resolve(ipc.invoke(channel, request))).resolves.toBe(result);

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
    expect(ipc.broker[method]).toHaveBeenCalledWith(request);
    expect(ipc.order).toEqual(["trust", method]);
  });

  it("does not reach the broker when the caller is untrusted", () => {
    const ipc = register();
    ipc.assertTrusted.mockImplementation(() => {
      throw new Error("Rejected untrusted renderer request");
    });

    expect(() => ipc.invoke(DESKTOP_IPC.previewConnect, {})).toThrow("Rejected untrusted renderer request");
    expect(ipc.broker.connect).not.toHaveBeenCalled();
  });

  it("answers an input refusal synchronously and forwards picker events with their sender", () => {
    const ipc = register();
    const sender = {};
    const refusal = { sender, returnValue: undefined as unknown } as unknown as IpcMainEvent;

    ipc.listeners.get(PREVIEW_AGENT_INPUT_REFUSAL_CHANNEL)!(refusal, "refused");
    ipc.listeners.get(PREVIEW_PICKER_EVENT_CHANNEL)!({ sender } as unknown as IpcMainEvent, "picked");

    expect(refusal.returnValue).toBe(true);
    expect(ipc.broker.reportInputRefusal).toHaveBeenCalledWith(sender, "refused");
    expect(ipc.broker.handlePickerEvent).toHaveBeenCalledWith(sender, "picked");
  });

  it("asks before showing a local capture and shows it only on approval", async () => {
    const approved = register();
    await expect(approved.invoke(DESKTOP_IPC.previewInspectEvidenceImage, {})).resolves.toBe(true);
    expect(approved.showMessageBox).toHaveBeenCalledWith(owner, expect.objectContaining({
      type: "warning",
      message: "Inspect this local Browser capture?",
      detail: "Capture 0123456789ab may contain private information. It stays on this device and is never shared with the agent.",
      buttons: ["Inspect capture", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    }));
    expect(approved.showEvidenceImage).toHaveBeenCalledWith(owner, { mimeType: "image/png", data: "" });

    const declined = register({ approve: false });
    await expect(declined.invoke(DESKTOP_IPC.previewInspectEvidenceImage, {})).resolves.toBe(false);
    expect(declined.showEvidenceImage).not.toHaveBeenCalled();
  });

  it("asks without a parent window when the sender has none", async () => {
    const ipc = register({ owner: null });

    await ipc.invoke(DESKTOP_IPC.previewInspectEvidenceImage, {});

    expect(ipc.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ type: "warning" }));
    expect(ipc.showEvidenceImage).toHaveBeenCalledWith(null, { mimeType: "image/png", data: "" });
  });

  it("rejects malformed app shortcut keys", () => {
    const ipc = register();

    expect(() => ipc.invoke(DESKTOP_IPC.syncAppShortcutKeys, "not-keys")).toThrow("Invalid app shortcut keys");
    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
  });
});
