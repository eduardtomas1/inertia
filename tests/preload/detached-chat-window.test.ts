import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DesktopBridge } from "../../src/shared/desktop";
import {
  DETACHED_CHAT_IPC,
  type DetachedChatBridge,
} from "../../src/shared/detached-chat-ipc";

const electron = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(async () => undefined),
  sendSync: vi.fn(() => true),
  on: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: electron.exposeInMainWorld },
  ipcRenderer: {
    invoke: electron.invoke,
    sendSync: electron.sendSync,
    on: electron.on,
    removeListener: electron.removeListener,
  },
}));

describe("detached chat preload", () => {
  let bridge: DetachedChatBridge;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    await import("../../src/preload/detached-chat");
    bridge = electron.exposeInMainWorld.mock.calls[0]![1] as DetachedChatBridge;
  });

  it("exposes only the popup-safe desktop capabilities", () => {
    expect(electron.exposeInMainWorld).toHaveBeenCalledOnce();
    expect(electron.exposeInMainWorld).toHaveBeenCalledWith(
      "inertia",
      bridge,
    );
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).sort()).toEqual([
      "beginAttachmentImport",
      "cancelAttachmentImport",
      "closeDetachedChat",
      "commitAttachmentImport",
      "copyText",
      "dictation",
      "dockDetachedChat",
      "finishAttachmentHandoff",
      "getAvailableEditors",
      "getPlatform",
      "getRuntimeConnection",
      "getWindowContext",
      "importAttachments",
      "mirrorDetachedChatDraft",
      "onRuntimeReady",
      "onSnapshot",
      "openAttachmentExternally",
      "openExternal",
      "openInMainWindow",
      "openProjectPath",
      "persistDetachedChatDraft",
      "prepareAttachmentHandoff",
      "releaseAttachment",
      "retargetDetachedChat",
      "saveAgentSecret",
      "selectAttachments",
      "setDetachedChatAlwaysOnTop",
      "showContextMenu",
      "snapshot",
    ]);

    for (const forbidden of [
      "openDetachedChat",
      "focusDetachedChat",
      "getDetachedChatWindows",
      "getPendingDetachedChatDrafts",
      "acknowledgeDetachedChatDraft",
      "onDetachedChatWindowsChanged",
      "onDetachedChatDraftChanged",
      "onDetachedChatDraftMirrored",
      "showThreadNotification",
      "onThreadNotificationActivated",
      "onMainWindowTarget",
      "checkAppUpdate",
      "exportRecoveryData",
      "getBackendCredentialState",
      "getPrivateConnectState",
      "previewConnect",
      "previewNavigate",
      "getAppHealth",
    ] satisfies (keyof DesktopBridge)[]) {
      expect(bridge).not.toHaveProperty(forbidden);
    }
  });

  it("forwards only the exact sender-bound and chat-safe IPC calls", async () => {
    const conversationId = "11111111-1111-4111-8111-111111111111";
    const request = { conversationId, title: "Detached chat" };
    const files = [{
      name: "image.png",
      mimeType: "image/png",
      data: new ArrayBuffer(1),
    }];
    const handoff = {
      requestId: "22222222-2222-4222-8222-222222222222",
      attachmentIds: ["33333333-3333-4333-8333-333333333333"],
    };
    const projectPath = {
      projectId: "44444444-4444-4444-8444-444444444444",
      conversationId,
      relativePath: "src/index.ts",
      action: "reveal" as const,
    };

    await bridge.getWindowContext();
    await bridge.setDetachedChatAlwaysOnTop(true);
    await bridge.retargetDetachedChat(request);
    const target = { kind: "new-chat" as const, projectId: projectPath.projectId };
    const terminalIds = ["66666666-6666-4666-8666-666666666666"];
    await bridge.dockDetachedChat("dock draft", terminalIds);
    await bridge.openInMainWindow(target);
    await bridge.closeDetachedChat("close draft", []);
    expect(bridge.persistDetachedChatDraft("native-close draft", terminalIds)).toBe(true);
    expect(bridge.mirrorDetachedChatDraft("live popup draft", terminalIds)).toBe(true);
    await bridge.getRuntimeConnection();
    await bridge.copyText("copy me");
    await bridge.selectAttachments("images");
    const importBatchId = "55555555-5555-4555-8555-555555555555";
    await bridge.beginAttachmentImport();
    await bridge.importAttachments(importBatchId, files);
    await bridge.commitAttachmentImport(importBatchId, [importBatchId]);
    await bridge.cancelAttachmentImport(importBatchId);
    await bridge.prepareAttachmentHandoff(handoff);
    await bridge.finishAttachmentHandoff(handoff.requestId);
    await bridge.releaseAttachment(handoff.attachmentIds[0]!);
    await bridge.openAttachmentExternally(handoff.attachmentIds[0]!);
    await bridge.openProjectPath(projectPath);
    await bridge.openExternal("https://example.com/");
    const menu = {
      kind: "message" as const, conversationId,
      role: "user" as const, hasSelection: false, anchor: { x: 1, y: 2 },
    };
    await bridge.showContextMenu(menu);
    const secret = { conversationId, requestId: handoff.requestId, secret: "fixture-detached" };
    await bridge.saveAgentSecret(secret);

    expect(electron.invoke.mock.calls).toEqual([
      [DETACHED_CHAT_IPC.getWindowContext],
      [DETACHED_CHAT_IPC.setAlwaysOnTop, true],
      [DETACHED_CHAT_IPC.retarget, request],
      [DETACHED_CHAT_IPC.dock, "dock draft", terminalIds],
      [DETACHED_CHAT_IPC.openInMain, target],
      [DETACHED_CHAT_IPC.close, "close draft", []],
      ["inertia:runtime-connection"],
      ["inertia:copy-text", "copy me"],
      ["inertia:select-attachments", "images"],
      ["inertia:begin-attachment-import"],
      ["inertia:import-attachments", importBatchId, files],
      ["inertia:commit-attachment-import", importBatchId, [importBatchId]],
      ["inertia:cancel-attachment-import", importBatchId],
      ["inertia:prepare-attachment-handoff", handoff],
      ["inertia:finish-attachment-handoff", handoff.requestId],
      ["inertia:release-attachment", handoff.attachmentIds[0]],
      ["inertia:open-attachment-externally", handoff.attachmentIds[0]],
      ["inertia:open-project-path", projectPath],
      ["inertia:open-external", "https://example.com/"],
      ["inertia:show-context-menu", menu],
      ["inertia:save-agent-secret", secret],
    ]);
    expect(electron.sendSync).toHaveBeenCalledWith(
      DETACHED_CHAT_IPC.persistDraft,
      "native-close draft",
      terminalIds,
    );
    expect(electron.sendSync).toHaveBeenCalledWith(
      DETACHED_CHAT_IPC.mirrorDraft,
      "live popup draft",
      terminalIds,
    );
    expect(bridge.getPlatform()).toBe(process.platform);
  });

  it("reports a rejected synchronous native-close handoff", () => {
    electron.sendSync.mockReturnValueOnce(false);

    expect(bridge.persistDetachedChatDraft("unconfirmed draft", [])).toBe(false);
  });

  it("subscribes to runtime readiness and removes the exact listener", () => {
    const listener = vi.fn();
    const dispose = bridge.onRuntimeReady(listener);
    expect(electron.on).toHaveBeenCalledOnce();
    expect(electron.on.mock.calls[0]?.[0]).toBe("inertia:runtime-ready");

    const handler = electron.on.mock.calls[0]?.[1] as (() => void) | undefined;
    handler?.();
    expect(listener).toHaveBeenCalledOnce();

    dispose();
    expect(electron.removeListener).toHaveBeenCalledWith(
      "inertia:runtime-ready",
      handler,
    );
  });
});
