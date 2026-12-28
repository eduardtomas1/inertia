import type { DesktopBridge } from "./desktop.js";

export const DETACHED_CHAT_IPC = {
  getWindowContext: "inertia:window-context",
  open: "inertia:detached-chat-open",
  focus: "inertia:detached-chat-focus",
  getWindows: "inertia:detached-chat-windows",
  windowsChanged: "inertia:detached-chat-windows-changed",
  draftChanged: "inertia:detached-chat-draft-changed",
  draftMirrored: "inertia:detached-chat-draft-mirrored",
  terminalHandoff: "inertia:detached-chat-terminal-handoff",
  getPendingDrafts: "inertia:detached-chat-pending-drafts",
  acknowledgeDraft: "inertia:detached-chat-acknowledge-draft",
  persistDraft: "inertia:detached-chat-persist-draft",
  mirrorDraft: "inertia:detached-chat-mirror-draft",
  setAlwaysOnTop: "inertia:detached-chat-always-on-top",
  retarget: "inertia:detached-chat-retarget",
  dock: "inertia:detached-chat-dock",
  close: "inertia:detached-chat-close",
  openInMain: "inertia:detached-chat-open-in-main",
  mainWindowTarget: "inertia:detached-chat-main-window-target",
} as const;

export type DetachedChatBridge = Pick<
  DesktopBridge,
  | "getWindowContext"
  | "setDetachedChatAlwaysOnTop"
  | "retargetDetachedChat"
  | "dockDetachedChat"
  | "openInMainWindow"
  | "closeDetachedChat"
  | "persistDetachedChatDraft"
  | "mirrorDetachedChatDraft"
  | "getRuntimeConnection"
  | "onRuntimeReady"
  | "copyText"
  | "dictation"
  | "saveAgentSecret"
  | "snapshot"
  | "onSnapshot"
  | "selectAttachments"
  | "beginAttachmentImport"
  | "importAttachments"
  | "commitAttachmentImport"
  | "cancelAttachmentImport"
  | "prepareAttachmentHandoff"
  | "finishAttachmentHandoff"
  | "releaseAttachment"
  | "openAttachmentExternally"
  | "openProjectPath"
  | "getAvailableEditors"
  | "openExternal"
  | "showContextMenu"
  | "getPlatform"
>;
