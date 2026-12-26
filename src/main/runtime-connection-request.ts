import type { IpcMain, IpcMainInvokeEvent } from "electron";

import type { DesktopWindowContext } from "../shared/desktop.js";
import { DESKTOP_IPC } from "../shared/desktop-ipc.js";
import type { RuntimeSupervisor } from "./runtime-supervisor.js";
import { RuntimeConnectionUnavailableError } from "./runtime-supervisor-connection.js";

function exactRestartRequest(value: unknown): boolean {
  return typeof value === "object"
    && value !== null
    && !Array.isArray(value)
    && Object.keys(value).length === 1
    && (value as { restart?: unknown }).restart === true;
}

export function applyRuntimeConnectionRequest(
  args: readonly unknown[],
  role: DesktopWindowContext["role"],
  supervisor: { restartFromUser(): boolean } | null,
): void {
  if (args.length === 0) return;
  if (args.length !== 1 || role !== "main" || !exactRestartRequest(args[0])) {
    throw new Error("Rejected invalid runtime connection request");
  }
  supervisor?.restartFromUser();
}

interface RuntimeConnectionIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  assertTrusted(
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments: number,
  ): DesktopWindowContext;
  runtime(): Pick<RuntimeSupervisor, "connection" | "detachedConnection" | "restartFromUser"> | null;
}

export function registerRuntimeConnectionIpc(options: RuntimeConnectionIpcOptions): void {
  options.ipcMain.handle(DESKTOP_IPC.getRuntimeConnection, (event, ...args) => {
    const context = options.assertTrusted(event, args.length, Math.min(args.length, 1));
    const runtime = options.runtime();
    applyRuntimeConnectionRequest(args, context.role, runtime);

    if (!runtime) {
      return {
        unavailable: true,
        code: "runtime-unavailable",
        retryable: false,
        message: "The local runtime is not available.",
      };
    }

    try {
      return context.role === "main"
        ? runtime.connection(true)
        : runtime.detachedConnection(
            context.conversationId,
            `web-contents:${event.sender.id}`,
          );
    } catch (error) {
      if (error instanceof RuntimeConnectionUnavailableError) {
        return error.connection;
      }
      throw error;
    }
  });
}
