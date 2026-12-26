// @inertia-test-suite portable
import { describe, expect, it, vi } from "vitest";

import type { IpcMainInvokeEvent } from "electron";

import {
  applyRuntimeConnectionRequest,
  registerRuntimeConnectionIpc,
} from "../../src/main/runtime-connection-request";
import { RuntimeConnectionUnavailableError } from "../../src/main/runtime-supervisor-connection";
import type { DesktopWindowContext } from "../../src/shared/desktop";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";

describe("runtime connection restart request", () => {
  it("restarts the stopped runtime only for an exact request from the main window", () => {
    const restartFromUser = vi.fn(() => true);
    applyRuntimeConnectionRequest([], "main", { restartFromUser });
    expect(restartFromUser).not.toHaveBeenCalled();
    applyRuntimeConnectionRequest([{ restart: true }], "main", { restartFromUser });
    expect(restartFromUser).toHaveBeenCalledOnce();
    applyRuntimeConnectionRequest([{ restart: true }], "main", null);
  });

  it.each([
    [[{ restart: false }]],
    [[{ restart: true, force: true }]],
    [[{}]],
    [[null]],
    [["restart"]],
    [[[true]]],
  ])("rejects the malformed request %j", (args) => {
    const restartFromUser = vi.fn(() => true);
    expect(() => applyRuntimeConnectionRequest(args, "main", { restartFromUser }))
      .toThrow("Rejected invalid runtime connection request");
    expect(restartFromUser).not.toHaveBeenCalled();
  });

  it("rejects a restart request from a detached chat window", () => {
    const restartFromUser = vi.fn(() => true);
    expect(() => applyRuntimeConnectionRequest([{ restart: true }], "detached-chat", { restartFromUser }))
      .toThrow("Rejected invalid runtime connection request");
    expect(restartFromUser).not.toHaveBeenCalled();
  });
});

describe("runtime connection IPC", () => {
  type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

  const event = { sender: { id: 7 } } as unknown as IpcMainInvokeEvent;
  const detachedChat = {
    role: "detached-chat",
    conversationId: "0a6ccd4f-6d3c-4b0e-9a51-4f1f0c3c7a11",
  } as DesktopWindowContext;

  function register(context: DesktopWindowContext, available = true) {
    let handler: Handler | undefined;
    const assertTrusted = vi.fn(() => context);
    const runtime = {
      connection: vi.fn((): unknown => "main-connection"),
      detachedConnection: vi.fn((): unknown => "detached-connection"),
      restartFromUser: vi.fn(() => true),
    };
    registerRuntimeConnectionIpc({
      ipcMain: {
        handle: (name: string, registered: Handler) => {
          expect(name).toBe(DESKTOP_IPC.getRuntimeConnection);
          handler = registered;
        },
      },
      assertTrusted,
      runtime: () => available ? runtime as never : null,
    });
    return { assertTrusted, runtime, connect: (...args: unknown[]) => handler!(event, ...args) };
  }

  it("gives the main window the main connection and consumes the recovery notice", () => {
    const ipc = register({ role: "main" });

    expect(ipc.connect()).toBe("main-connection");
    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 0, 0);
    expect(ipc.runtime.connection).toHaveBeenCalledWith(true);
    expect(ipc.runtime.restartFromUser).not.toHaveBeenCalled();
  });

  it("restarts on an exact restart request before connecting", () => {
    const ipc = register({ role: "main" });

    expect(ipc.connect({ restart: true })).toBe("main-connection");
    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
    expect(ipc.runtime.restartFromUser).toHaveBeenCalledOnce();
  });

  it("scopes a detached chat to its own conversation and window", () => {
    const ipc = register(detachedChat);

    expect(ipc.connect()).toBe("detached-connection");
    expect(ipc.runtime.detachedConnection).toHaveBeenCalledWith(
      "0a6ccd4f-6d3c-4b0e-9a51-4f1f0c3c7a11",
      "web-contents:7",
    );
    expect(ipc.runtime.connection).not.toHaveBeenCalled();
  });

  it("expects at most one argument and rejects extra ones", () => {
    const ipc = register({ role: "main" });

    expect(() => ipc.connect({ restart: true }, "extra"))
      .toThrow("Rejected invalid runtime connection request");
    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 2, 1);
  });

  it("reports an unavailable runtime as a value", () => {
    expect(register({ role: "main" }, false).connect()).toEqual({
      unavailable: true,
      code: "runtime-unavailable",
      retryable: false,
      message: "The local runtime is not available.",
    });
  });

  it("returns the typed unavailable connection and rethrows anything else", () => {
    const unavailable = { unavailable: true, code: "runtime-starting", retryable: true, message: "Starting." };
    const typed = register({ role: "main" });
    typed.runtime.connection.mockImplementation(() => {
      throw new RuntimeConnectionUnavailableError(unavailable as never);
    });
    expect(typed.connect()).toBe(unavailable);

    const broken = register({ role: "main" });
    broken.runtime.connection.mockImplementation(() => {
      throw new Error("supervisor failure");
    });
    expect(() => broken.connect()).toThrow("supervisor failure");
  });
});
