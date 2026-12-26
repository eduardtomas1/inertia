import type { IpcMain, IpcMainInvokeEvent } from "electron";

import {
  DESKTOP_NOTIFICATION_COPY,
  parseDesktopNotificationRequest,
} from "../shared/desktop.js";
import { DESKTOP_IPC } from "../shared/desktop-ipc.js";

const RETAINED_NOTIFICATION_LIMIT = 32;

interface ThreadNotification {
  once(event: "close" | "failed" | "click", listener: () => void): unknown;
  show(): void;
}

interface ThreadNotificationIpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  assertTrusted(
    event: IpcMainInvokeEvent,
    argumentCount: number,
    expectedArguments?: number,
  ): void;
  notificationsSupported(): boolean;
  createNotification(content: { title: string; body: string }): ThreadNotification;
  chatFocused(conversationId: string): boolean;
  appInForeground(): boolean;
  openChat(conversationId: string): Promise<void>;
}

export function registerThreadNotificationIpc(options: ThreadNotificationIpcOptions): void {
  const shown = new Set<ThreadNotification>();

  options.ipcMain.handle(DESKTOP_IPC.showThreadNotification, (event, ...args) => {
    options.assertTrusted(event, args.length, 1);
    const request = parseDesktopNotificationRequest(args[0]);
    if (!request) throw new Error("Invalid desktop notification request");
    if (options.chatFocused(request.conversationId)) return false;
    if (request.onlyInBackground && options.appInForeground()) return false;
    if (!options.notificationsSupported()) return false;

    const [title, body] = DESKTOP_NOTIFICATION_COPY[request.kind];
    const notification = options.createNotification({ title, body });
    shown.add(notification);
    if (shown.size > RETAINED_NOTIFICATION_LIMIT) {
      shown.delete(shown.values().next().value!);
    }
    const forget = (): void => {
      shown.delete(notification);
    };
    notification.once("close", forget);
    notification.once("failed", forget);
    notification.once("click", () => {
      forget();
      void options.openChat(request.conversationId).catch((error: unknown) => {
        console.error("Failed to activate a thread notification", error);
      });
    });
    notification.show();
    return true;
  });
}
