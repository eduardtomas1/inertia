import type { IpcMainInvokeEvent } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

import { registerThreadNotificationIpc } from "../../src/main/thread-notification-ipc";
import { DESKTOP_IPC } from "../../src/shared/desktop-ipc";

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type NotificationEvent = "close" | "failed" | "click";

const event = {} as IpcMainInvokeEvent;
const CONVERSATION_ID = "0a6ccd4f-6d3c-4b0e-9a51-4f1f0c3c7a11";

class FakeNotification {
  readonly listeners = new Map<NotificationEvent, () => void>();
  readonly show = vi.fn();

  constructor(readonly content: { title: string; body: string }) {}

  once(name: NotificationEvent, listener: () => void): this {
    this.listeners.set(name, listener);
    return this;
  }

  emit(name: NotificationEvent): void {
    this.listeners.get(name)?.();
  }
}

function register(overrides: {
  supported?: boolean;
  chatFocused?: boolean;
  appInForeground?: boolean;
  openChat?: (conversationId: string) => Promise<void>;
} = {}) {
  const handlers = new Map<string, Handler>();
  const created: FakeNotification[] = [];
  const assertTrusted = vi.fn();
  const openChat = vi.fn(overrides.openChat ?? (async () => undefined));
  registerThreadNotificationIpc({
    ipcMain: { handle: (name: string, handler: Handler) => { handlers.set(name, handler); } },
    assertTrusted,
    notificationsSupported: () => overrides.supported ?? true,
    createNotification: (content) => {
      const notification = new FakeNotification(content);
      created.push(notification);
      return notification;
    },
    chatFocused: () => overrides.chatFocused ?? false,
    appInForeground: () => overrides.appInForeground ?? false,
    openChat,
  });
  return {
    assertTrusted,
    created,
    openChat,
    show: (request: unknown) => handlers.get(DESKTOP_IPC.showThreadNotification)!(event, request),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("thread notification IPC", () => {
  it("shows the notification for the requested kind and opens the chat on click", async () => {
    const ipc = register();

    expect(ipc.show({ conversationId: CONVERSATION_ID, kind: "approval" })).toBe(true);

    expect(ipc.assertTrusted).toHaveBeenCalledWith(event, 1, 1);
    expect(ipc.created).toHaveLength(1);
    expect(ipc.created[0]!.content).toEqual({
      title: "Inertia needs approval",
      body: "A coding task is waiting for approval.",
    });
    expect(ipc.created[0]!.show).toHaveBeenCalledOnce();

    ipc.created[0]!.emit("click");
    expect(ipc.openChat).toHaveBeenCalledWith(CONVERSATION_ID);
  });

  it("rejects a malformed request before creating a notification", () => {
    const ipc = register();

    expect(() => ipc.show({ conversationId: "not-a-uuid", kind: "completed" }))
      .toThrow("Invalid desktop notification request");
    expect(() => ipc.show({ conversationId: CONVERSATION_ID, kind: "unknown" }))
      .toThrow("Invalid desktop notification request");
    expect(ipc.created).toHaveLength(0);
  });

  it("stays quiet when the chat is already focused in its own window", () => {
    const ipc = register({ chatFocused: true });

    expect(ipc.show({ conversationId: CONVERSATION_ID, kind: "completed" })).toBe(false);
    expect(ipc.created).toHaveLength(0);
  });

  it("applies the background-only gate only when the request asks for it", () => {
    const ipc = register({ appInForeground: true });

    expect(ipc.show({ conversationId: CONVERSATION_ID, kind: "completed", onlyInBackground: true }))
      .toBe(false);
    expect(ipc.show({ conversationId: CONVERSATION_ID, kind: "completed", onlyInBackground: false }))
      .toBe(true);
    expect(ipc.show({ conversationId: CONVERSATION_ID, kind: "completed" })).toBe(true);
    expect(ipc.created).toHaveLength(2);
  });

  it("reports false when the platform cannot show notifications", () => {
    const ipc = register({ supported: false });

    expect(ipc.show({ conversationId: CONVERSATION_ID, kind: "failed" })).toBe(false);
    expect(ipc.created).toHaveLength(0);
  });

  it("logs a failed activation instead of rejecting unhandled", async () => {
    const failure = new Error("window unavailable");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ipc = register({ openChat: async () => { throw failure; } });

    ipc.show({ conversationId: CONVERSATION_ID, kind: "input" });
    ipc.created[0]!.emit("click");
    await vi.waitFor(() => {
      expect(logged).toHaveBeenCalledWith("Failed to activate a thread notification", failure);
    });
  });
});
