import { lstat } from "node:fs/promises";
import { extname } from "node:path";

import { ipcMain, type IpcMainInvokeEvent } from "electron";

import type { RuntimeEditorContextResult } from "../node/runtime-editor-protocol.js";
import {
  parseOpenProjectPathRequest,
  type DesktopWindowContext,
  type OpenProjectPathRequest,
} from "../shared/desktop.js";
import { DESKTOP_IPC } from "../shared/desktop-ipc.js";
import {
  isEditorId,
  parseGetAvailableEditorsRequest,
  type DetectedEditor,
  type EditorPosition,
  type PreferredEditor,
} from "../shared/editors.js";
import type { EditorLauncher } from "./editor-launcher.js";
import { openDesktopLink, type DesktopLinkShell } from "./external-link-open.js";
import { openAuthorizedProjectPath } from "./project-path-open.js";

interface EditorIpcOptions {
  channel: string;
  assertTrusted: (
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments: number,
  ) => DesktopWindowContext;
  launcher: EditorLauncher;
}

export interface EditorRuntimeBridge {
  editorContext(filePath?: string, conversationId?: string): Promise<RuntimeEditorContextResult>;
}

export function registerEditorIpc(options: EditorIpcOptions): void {
  ipcMain.handle(options.channel, async (event, ...args) => {
    if (args.length > 1) {
      options.assertTrusted(event, args.length, 1);
    }
    options.assertTrusted(event, args.length, args.length);
    const request = parseGetAvailableEditorsRequest(args[0]);
    if (!request) {
      throw new Error("Invalid editor list request");
    }
    return await options.launcher.detectAvailableEditors(request);
  });
}

export async function resolveContextMenuEditorState(
  launcher: EditorLauncher,
  runtime: EditorRuntimeBridge | null,
): Promise<{ preferredEditor: PreferredEditor; detectedEditors: DetectedEditor[] }> {
  const [detectedEditors, context] = await Promise.all([
    launcher.detectAvailableEditors().catch(() => [] as DetectedEditor[]),
    runtime
      ? runtime.editorContext().catch(() => ({ preferredEditor: "system" as const }))
      : Promise.resolve({ preferredEditor: "system" as const }),
  ]);
  return { preferredEditor: context.preferredEditor, detectedEditors };
}

async function openProjectPathInEditor(
  launcher: EditorLauncher,
  runtime: EditorRuntimeBridge,
  resolvedPath: string,
  request: OpenProjectPathRequest,
): Promise<string> {
  const context = await runtime.editorContext(resolvedPath, request.conversationId);
  if (!context.authorizedPath || !context.projectRoot) {
    throw new Error("The requested path is outside the authorized project.");
  }
  const editor = request.editor ?? (isEditorId(context.preferredEditor) ? context.preferredEditor : null);
  if (!editor) {
    throw new Error("Choose an editor in Settings before opening files in an editor.");
  }
  await launcher.launchEditor({
    editor,
    targetPath: context.authorizedPath,
    authorizedRoot: context.projectRoot,
    projectRoot: context.projectRoot,
    ...(request.line !== undefined ? { line: request.line } : {}),
    ...(request.column !== undefined ? { column: request.column } : {}),
  });
  return "";
}

async function launchResolvedPreferredEditor(
  launcher: EditorLauncher,
  context: RuntimeEditorContextResult,
  position: EditorPosition,
): Promise<boolean> {
  if (!isEditorId(context.preferredEditor) || !context.authorizedPath || !context.projectRoot) {
    return false;
  }
  const metadata = await lstat(context.authorizedPath).catch(() => null);
  if (!metadata || !metadata.isFile() || metadata.isSymbolicLink()) {
    return false;
  }
  if (extname(context.authorizedPath).toLowerCase() === ".code-workspace") {
    return false;
  }
  await launcher.launchEditor({
    editor: context.preferredEditor,
    targetPath: context.authorizedPath,
    authorizedRoot: context.projectRoot,
    projectRoot: context.projectRoot,
    ...(position.line !== undefined ? { line: position.line } : {}),
    ...(position.column !== undefined ? { column: position.column } : {}),
  });
  return true;
}

export async function openAuthorizedDesktopLink(
  value: unknown,
  shell: DesktopLinkShell,
  launcher: EditorLauncher,
  runtime: EditorRuntimeBridge | null,
  conversationId?: string,
): Promise<void> {
  let resolvedContext: RuntimeEditorContextResult | null = null;
  await openDesktopLink(
    value,
    shell,
    process.platform,
    async (authorizedPath, position) => {
      if (!resolvedContext || resolvedContext.authorizedPath !== authorizedPath) {
        return false;
      }
      return await launchResolvedPreferredEditor(launcher, resolvedContext, position);
    },
    async (filePath) => {
      if (conversationId !== undefined) {
        // Detached chat windows are strictly scoped to their own conversation's project.
        if (!runtime) return null;
        const context = await runtime.editorContext(filePath, conversationId).catch(() => null);
        if (!context?.authorizedPath || !context.projectRoot) return null;
        resolvedContext = context;
        return context.authorizedPath;
      }
      const context = runtime
        ? await runtime.editorContext(filePath).catch(() => null)
        : null;
      if (context?.authorizedPath && context.projectRoot) {
        resolvedContext = context;
        return context.authorizedPath;
      }
      // Outside-project links from the main workbench still pass through
      // openAuthorizedProjectPath("open-link"), which restricts opening to
      // inert document/media extensions and reveals anything launchable.
      return filePath;
    },
  );
}

interface ProjectLinkRuntime extends EditorRuntimeBridge {
  resolveProjectPath(request: OpenProjectPathRequest): Promise<string>;
}

interface ProjectLinkIpcOptions {
  assertTrusted: EditorIpcOptions["assertTrusted"];
  launcher: EditorLauncher;
  runtime(): ProjectLinkRuntime | null;
  shell: DesktopLinkShell;
}

export function registerProjectLinkIpc(options: ProjectLinkIpcOptions): void {
  ipcMain.handle(DESKTOP_IPC.openProjectPath, async (event, ...args) => {
    const context = options.assertTrusted(event, args.length, 1);
    const request = parseOpenProjectPathRequest(args[0]);
    if (!request) throw new Error("Invalid project path request");
    if (context.role === "detached-chat" && request.conversationId !== context.conversationId) {
      throw new Error("Detached chats can open files only for their owned conversation");
    }
    const runtime = options.runtime();
    if (!runtime) throw new Error("The local runtime is not available");
    const path = await runtime.resolveProjectPath(request);
    if (request.action === "open-in-editor") {
      return openProjectPathInEditor(options.launcher, runtime, path, request);
    }
    return openAuthorizedProjectPath(path, request.action, options.shell);
  });

  ipcMain.handle(DESKTOP_IPC.openExternal, async (event, ...args) => {
    const context = options.assertTrusted(event, args.length, 1);
    const [value] = args;
    const conversationId = context.role === "detached-chat" ? context.conversationId : undefined;
    await openAuthorizedDesktopLink(value, options.shell, options.launcher, options.runtime(), conversationId);
  });
}
