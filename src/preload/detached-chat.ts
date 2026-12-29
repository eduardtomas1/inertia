import { contextBridge, ipcRenderer } from "electron";
import type {
  DesktopBridge,
} from "../shared/desktop.js";
import {
  type DetachedChatBridge,
} from "../shared/detached-chat-ipc.js";

const IPC = {
  getRuntimeConnection: "inertia:runtime-connection",
  runtimeReady: "inertia:runtime-ready",
  copyText: "inertia:copy-text",
  dictation: "inertia:dictation",
  selectAttachments: "inertia:select-attachments",
  beginAttachmentImport: "inertia:begin-attachment-import",
  importAttachments: "inertia:import-attachments",
  commitAttachmentImport: "inertia:commit-attachment-import",
  cancelAttachmentImport: "inertia:cancel-attachment-import",
  prepareAttachmentHandoff: "inertia:prepare-attachment-handoff",
  finishAttachmentHandoff: "inertia:finish-attachment-handoff",
  releaseAttachment: "inertia:release-attachment",
  openAttachmentExternally: "inertia:open-attachment-externally",
  openProjectPath: "inertia:open-project-path",
  getAvailableEditors: "inertia:get-available-editors",
  openExternal: "inertia:open-external",
  showContextMenu: "inertia:show-context-menu",
  snapshot: "inertia:snapshot",
  snapshotReady: "inertia:snapshot-ready",
  saveAgentSecret: "inertia:save-agent-secret",
} as const;
// Keep preload entry points self-contained: sandboxed Electron preloads cannot
// require Rollup's relative shared chunks at runtime.
const DETACHED_CHAT_IPC = {
  getWindowContext: "inertia:window-context",
  persistDraft: "inertia:detached-chat-persist-draft",
  mirrorDraft: "inertia:detached-chat-mirror-draft",
  setAlwaysOnTop: "inertia:detached-chat-always-on-top",
  retarget: "inertia:detached-chat-retarget",
  dock: "inertia:detached-chat-dock",
  close: "inertia:detached-chat-close",
  openInMain: "inertia:detached-chat-open-in-main",
} as const;

const bridge = Object.freeze({
  getWindowContext: () =>
    ipcRenderer.invoke(DETACHED_CHAT_IPC.getWindowContext) as ReturnType<
      DesktopBridge["getWindowContext"]
    >,
  setDetachedChatAlwaysOnTop: (alwaysOnTop: boolean) =>
    ipcRenderer.invoke(
      DETACHED_CHAT_IPC.setAlwaysOnTop,
      alwaysOnTop === true,
    ) as ReturnType<DesktopBridge["setDetachedChatAlwaysOnTop"]>,
  retargetDetachedChat: (
    request: Parameters<DesktopBridge["retargetDetachedChat"]>[0],
  ) => ipcRenderer.invoke(
    DETACHED_CHAT_IPC.retarget,
    request,
  ) as ReturnType<DesktopBridge["retargetDetachedChat"]>,
  dockDetachedChat: (draft: string, terminalIds: readonly string[]) =>
    ipcRenderer.invoke(DETACHED_CHAT_IPC.dock, draft, terminalIds) as ReturnType<
      DesktopBridge["dockDetachedChat"]
    >,
  openInMainWindow: (
    target: Parameters<DesktopBridge["openInMainWindow"]>[0],
  ) => ipcRenderer.invoke(
    DETACHED_CHAT_IPC.openInMain,
    target,
  ) as ReturnType<DesktopBridge["openInMainWindow"]>,
  closeDetachedChat: (draft: string, terminalIds: readonly string[]) =>
    ipcRenderer.invoke(DETACHED_CHAT_IPC.close, draft, terminalIds) as ReturnType<
      DesktopBridge["closeDetachedChat"]
    >,
  persistDetachedChatDraft: (draft: string, terminalIds: readonly string[]) => {
    return ipcRenderer.sendSync(
      DETACHED_CHAT_IPC.persistDraft,
      typeof draft === "string" ? draft : "",
      terminalIds,
    ) === true;
  },
  mirrorDetachedChatDraft: (draft: string, terminalIds: readonly string[]) => {
    return ipcRenderer.sendSync(
      DETACHED_CHAT_IPC.mirrorDraft,
      typeof draft === "string" ? draft : "",
      terminalIds,
    ) === true;
  },
  getRuntimeConnection: () =>
    ipcRenderer.invoke(IPC.getRuntimeConnection) as ReturnType<
      DesktopBridge["getRuntimeConnection"]
    >,
  onRuntimeReady: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.runtimeReady, handler);
    return () => ipcRenderer.removeListener(IPC.runtimeReady, handler);
  },
  saveAgentSecret: (request: Parameters<DesktopBridge["saveAgentSecret"]>[0]) =>
    ipcRenderer.invoke(IPC.saveAgentSecret, request) as ReturnType<DesktopBridge["saveAgentSecret"]>,
  dictation: (request: import("../shared/dictation").DictationRequest) =>
    ipcRenderer.invoke(IPC.dictation, request),
  copyText: (text: string) =>
    ipcRenderer.invoke(
      IPC.copyText,
      typeof text === "string" ? text : "",
    ) as ReturnType<DesktopBridge["copyText"]>,
  snapshot: (request: import("../shared/snapshots").SnapshotRequest) => ipcRenderer.invoke(IPC.snapshot, request),
  onSnapshot: (listener: (delivery: import("../shared/snapshots").SnapshotDelivery) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, delivery: import("../shared/snapshots").SnapshotDelivery): void => listener(delivery);
    ipcRenderer.on(IPC.snapshotReady, handler);
    return () => { ipcRenderer.removeListener(IPC.snapshotReady, handler); };
  },
  selectAttachments: (
    mode: Parameters<DesktopBridge["selectAttachments"]>[0],
  ) => ipcRenderer.invoke(
    IPC.selectAttachments,
    mode,
  ) as ReturnType<DesktopBridge["selectAttachments"]>,
  beginAttachmentImport: () => ipcRenderer.invoke(
    IPC.beginAttachmentImport,
  ) as ReturnType<DesktopBridge["beginAttachmentImport"]>,
  importAttachments: (
    batchId: string,
    files: Parameters<DesktopBridge["importAttachments"]>[1],
  ) => ipcRenderer.invoke(
    IPC.importAttachments,
    batchId,
    files,
  ) as ReturnType<DesktopBridge["importAttachments"]>,
  commitAttachmentImport: (batchId: string, adoptedAttachmentIds: string[]) => ipcRenderer.invoke(
    IPC.commitAttachmentImport,
    batchId,
    adoptedAttachmentIds,
  ) as ReturnType<DesktopBridge["commitAttachmentImport"]>,
  cancelAttachmentImport: (batchId: string) => ipcRenderer.invoke(
    IPC.cancelAttachmentImport,
    batchId,
  ) as ReturnType<DesktopBridge["cancelAttachmentImport"]>,
  prepareAttachmentHandoff: (
    request: Parameters<DesktopBridge["prepareAttachmentHandoff"]>[0],
  ) => ipcRenderer.invoke(
    IPC.prepareAttachmentHandoff,
    request,
  ) as ReturnType<DesktopBridge["prepareAttachmentHandoff"]>,
  finishAttachmentHandoff: (requestId: string) =>
    ipcRenderer.invoke(
      IPC.finishAttachmentHandoff,
      requestId,
    ) as ReturnType<DesktopBridge["finishAttachmentHandoff"]>,
  releaseAttachment: (id: string) =>
    ipcRenderer.invoke(
      IPC.releaseAttachment,
      id,
    ) as ReturnType<DesktopBridge["releaseAttachment"]>,
  openAttachmentExternally: (id: string) =>
    ipcRenderer.invoke(
      IPC.openAttachmentExternally,
      id,
    ) as ReturnType<DesktopBridge["openAttachmentExternally"]>,
  openProjectPath: (
    request: Parameters<DesktopBridge["openProjectPath"]>[0],
  ) => ipcRenderer.invoke(
    IPC.openProjectPath,
    request,
  ) as ReturnType<DesktopBridge["openProjectPath"]>,
  getAvailableEditors: (
    request?: Parameters<DesktopBridge["getAvailableEditors"]>[0],
  ) => (request === undefined
    ? ipcRenderer.invoke(IPC.getAvailableEditors)
    : ipcRenderer.invoke(IPC.getAvailableEditors, { refresh: request.refresh === true })) as ReturnType<
    DesktopBridge["getAvailableEditors"]
  >,
  openExternal: (url: string) =>
    ipcRenderer.invoke(
      IPC.openExternal,
      url,
    ) as ReturnType<DesktopBridge["openExternal"]>,
  showContextMenu: (
    request: Parameters<DesktopBridge["showContextMenu"]>[0],
  ) => ipcRenderer.invoke(
    IPC.showContextMenu,
    request,
  ) as ReturnType<DesktopBridge["showContextMenu"]>,
  getPlatform: () => process.platform,
} satisfies DetachedChatBridge);

contextBridge.exposeInMainWorld("inertia", bridge);
