import type { IpcMainInvokeEvent } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DesktopWindowContext } from "../../src/shared/desktop";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const native = vi.hoisted(() => ({
  handlers: new Map<string, (...args: never[]) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: never[]) => unknown) => {
      native.handlers.set(name, handler);
    },
  },
}));

const { registerProjectLinkIpc } = await import("../../src/main/editor-ipc");

const event = {} as IpcMainInvokeEvent;
const PROJECT_ID = "5b0d7a3e-2a52-4f0e-8a65-1f3f4f2a9c10";
const OWNED_CONVERSATION_ID = "0a6ccd4f-6d3c-4b0e-9a51-4f1f0c3c7a11";
const OTHER_CONVERSATION_ID = "7c1e2b9a-4d5f-4c6b-8e7a-9b0c1d2e3f40";
const detachedChat = {
  role: "detached-chat",
  conversationId: OWNED_CONVERSATION_ID,
} as DesktopWindowContext;

function register(context: DesktopWindowContext, options: { runtimeAvailable?: boolean } = {}) {
  const assertTrusted = vi.fn(() => context);
  const runtime = {
    resolveProjectPath: vi.fn(async () => "/project/notes.md"),
    editorContext: vi.fn(async () => ({
      preferredEditor: "vscode" as const,
      authorizedPath: "/project/notes.md",
      projectRoot: "/project",
    })),
  };
  const launcher = { launchEditor: vi.fn(async () => undefined) };
  const shell = {
    openExternal: vi.fn(async () => undefined),
    openPath: vi.fn(async () => ""),
    showItemInFolder: vi.fn(),
  };
  registerProjectLinkIpc({
    assertTrusted,
    launcher: launcher as never,
    runtime: () => options.runtimeAvailable === false ? null : runtime as never,
    shell,
  });
  return {
    assertTrusted,
    runtime,
    launcher,
    shell,
    openProjectPath: (request: unknown) =>
      (native.handlers.get(DESKTOP_IPC.openProjectPath) as Handler)(event, request),
    openExternal: (value: unknown) =>
      (native.handlers.get(DESKTOP_IPC.openExternal) as Handler)(event, value),
  };
}

beforeEach(() => {
  native.handlers.clear();
});

describe("project link IPC", () => {
  it("reveals a resolved project path", async () => {
    const ipc = register({ role: "main" });
    const request = { projectId: PROJECT_ID, relativePath: "notes.md", action: "reveal" };

    await expect(ipc.openProjectPath(request)).resolves.toBe("");

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
    expect(ipc.runtime.resolveProjectPath).toHaveBeenCalledWith(request);
    expect(ipc.shell.showItemInFolder).toHaveBeenCalledWith("/project/notes.md");
  });

  it("opens a resolved project path in the requested editor", async () => {
    const ipc = register({ role: "main" });

    await expect(ipc.openProjectPath({
      projectId: PROJECT_ID,
      relativePath: "notes.md",
      action: "open-in-editor",
      editor: "vscode",
      line: 12,
    })).resolves.toBe("");

    expect(ipc.launcher.launchEditor).toHaveBeenCalledWith({
      editor: "vscode",
      targetPath: "/project/notes.md",
      authorizedRoot: "/project",
      projectRoot: "/project",
      line: 12,
    });
  });

  it("rejects a malformed request before resolving anything", async () => {
    const ipc = register({ role: "main" });

    await expect(ipc.openProjectPath({ projectId: PROJECT_ID, relativePath: "../outside", action: "reveal" }))
      .rejects.toThrow("Invalid project path request");
    expect(ipc.runtime.resolveProjectPath).not.toHaveBeenCalled();
  });

  it("keeps a detached chat inside its own conversation", async () => {
    const ipc = register(detachedChat);

    await expect(ipc.openProjectPath({
      projectId: PROJECT_ID,
      conversationId: OTHER_CONVERSATION_ID,
      relativePath: "notes.md",
      action: "reveal",
    })).rejects.toThrow("Detached chats can open files only for their owned conversation");
    await expect(ipc.openProjectPath({ projectId: PROJECT_ID, relativePath: "notes.md", action: "reveal" }))
      .rejects.toThrow("Detached chats can open files only for their owned conversation");
    expect(ipc.runtime.resolveProjectPath).not.toHaveBeenCalled();

    await expect(ipc.openProjectPath({
      projectId: PROJECT_ID,
      conversationId: OWNED_CONVERSATION_ID,
      relativePath: "notes.md",
      action: "reveal",
    })).resolves.toBe("");
  });

  it("fails when the runtime is not available", async () => {
    const ipc = register({ role: "main" }, { runtimeAvailable: false });

    await expect(ipc.openProjectPath({ projectId: PROJECT_ID, relativePath: "notes.md", action: "reveal" }))
      .rejects.toThrow("The local runtime is not available");
  });

  it("opens a web link in the system browser", async () => {
    const ipc = register({ role: "main" });

    await ipc.openExternal("https://example.com/docs");

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
    expect(ipc.shell.openExternal).toHaveBeenCalledWith("https://example.com/docs");
  });
});
