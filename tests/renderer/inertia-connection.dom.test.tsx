import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clientCommandSchema,
  defaultSettings,
  MAX_WORKSPACE_FILE_EDIT_BYTES,
  type ServerEvent,
} from "../../src/shared/contracts";
import {
  AGENT_WORKFLOW_REQUEST_TIMEOUT_MS,
  BACKEND_PROFILE_DISCOVERY_REQUEST_TIMEOUT_MS,
  BACKEND_PROFILE_PROBE_REQUEST_TIMEOUT_MS,
  DUO_CANCEL_REQUEST_TIMEOUT_MS,
  DUO_DISPATCH_REQUEST_TIMEOUT_MS,
  GIT_READ_REQUEST_TIMEOUT_MS,
  MESSAGE_SEND_PREPARATION_TIMEOUT_MS,
  MESSAGE_SEND_REQUEST_TIMEOUT_MS,
  WORKSPACE_ENTRY_REQUEST_TIMEOUT_MS,
  WORKSPACE_FILE_REQUEST_TIMEOUT_MS,
  WORKSPACE_GIT_REFRESH_REQUEST_TIMEOUT_MS,
} from "../../src/shared/runtime-command-timeouts";
import { useInertiaConnection } from "../../src/renderer/src/hooks/useInertiaConnection";
import { runtimeCommandDelivery } from "../../src/renderer/src/utils/connectionMessages";
import { publishWatcherLive, resetWatcherLiveStore, useWatcherLive } from "../../src/renderer/src/utils/watcherLiveStore";

class FakeWebSocket extends EventTarget {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.OPEN;
  readonly send = vi.fn();
  readonly close = vi.fn(() => {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  });

  constructor(readonly url: string) {
    super();
    FakeWebSocket.instances.push(this);
  }
}

afterEach(() => {
  vi.useRealTimers();
  FakeWebSocket.instances = [];
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "inertia");
});

describe("useInertiaConnection", () => {
  it("reconnects immediately when the utility runtime announces readiness", async () => {
    let announceReady: (() => void) | undefined;
    const getRuntimeConnection = vi.fn()
      .mockResolvedValueOnce({
        unavailable: true,
        code: "runtime-starting",
        retryable: true,
        message: "The local service is starting.",
      })
      .mockResolvedValue({
        websocketUrl: "ws://127.0.0.1:12345/runtime/test",
      });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection,
        onRuntimeReady: vi.fn((listener: () => void) => {
          announceReady = listener;
          return vi.fn();
        }),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    renderHook(() => useInertiaConnection());
    await waitFor(() => expect(getRuntimeConnection).toHaveBeenCalledTimes(1));
    expect(FakeWebSocket.instances).toHaveLength(0);

    announceReady?.();

    await waitFor(() => expect(getRuntimeConnection).toHaveBeenCalledTimes(2));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("reports a stopped runtime and restarts it through the runtime connection channel", async () => {
    const getRuntimeConnection = vi.fn()
      .mockResolvedValueOnce({
        unavailable: true,
        code: "runtime-stopped",
        retryable: false,
        restartable: true,
        message: "The local service stopped. Restart it to continue.",
      })
      .mockResolvedValueOnce({
        unavailable: true,
        code: "runtime-starting",
        retryable: true,
        message: "The local service is starting.",
      })
      .mockResolvedValue({ websocketUrl: "ws://127.0.0.1:12345/runtime/test" });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getRuntimeConnection, onRuntimeReady: vi.fn(() => vi.fn()) },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(hook.result.current.runtimeStopped).toEqual({
      restartable: true, message: "The local service stopped. Restart it to continue.",
    }));
    expect(hook.result.current.status).toBe("offline");

    await act(async () => hook.result.current.restartRuntime());

    expect(getRuntimeConnection).toHaveBeenNthCalledWith(2, { restart: true });
    expect(hook.result.current.runtimeStopped).toBeNull();
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1), { timeout: 2_000 });
    expect(getRuntimeConnection).toHaveBeenLastCalledWith();
  });

  it("reports a stopped runtime that cannot be restarted from the app", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn().mockResolvedValue({
          unavailable: true,
          code: "prior-runtime-cleanup-unconfirmed",
          retryable: false,
          message: "Restart the computer.",
        }),
        onRuntimeReady: vi.fn(() => vi.fn()),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(hook.result.current.runtimeStopped).toEqual({
      restartable: false, message: "Restart the computer.",
    }));
  });

  it("reconnects and returns online after the runtime socket fails before opening", async () => {
    const getRuntimeConnection = vi.fn().mockResolvedValue({
      websocketUrl: "ws://127.0.0.1:12345/runtime/test",
    });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection,
        onRuntimeReady: vi.fn(() => vi.fn()),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    vi.useFakeTimers();
    const failed = FakeWebSocket.instances[0]!;
    act(() => {
      failed.readyState = 3;
      failed.dispatchEvent(new Event("error"));
      failed.dispatchEvent(new Event("close"));
    });
    expect(hook.result.current.status).toBe("offline");
    expect(failed.close).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(599));
    expect(FakeWebSocket.instances).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(251));
    expect(getRuntimeConnection).toHaveBeenCalledTimes(2);
    expect(FakeWebSocket.instances).toHaveLength(2);

    const reconnected = FakeWebSocket.instances[1]!;
    const sync = { runtimeGeneration: "runtime-after-failed-open", latestSequence: 0 };
    act(() => {
      reconnected.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({
          type: "server.welcome",
          protocolVersion: 1,
          snapshot: {
            projects: [],
            conversations: [],
            runs: [],
            providers: [],
            settings: defaultSettings,
            activeProjectId: null,
            activeConversationId: null,
            sync,
          },
          sync,
        }),
      }));
      reconnected.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({ type: "runtime.sync.completed", sync }),
      }));
    });
    await vi.waitFor(() => expect(hook.result.current.status).toBe("online"));
    expect(hook.result.current.error).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it("drops a finished check's live phase when a snapshot resyncs the links", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn().mockResolvedValue({ websocketUrl: "ws://127.0.0.1:12345/runtime/test" }),
        onRuntimeReady: vi.fn(() => vi.fn()),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    resetWatcherLiveStore();
    publishWatcherLive({
      type: "watcher.live",
      linkId: "link-1",
      watcherConversationId: "watcher-1",
      turnId: "turn-1",
      phase: "writing",
      label: null,
      at: "2026-10-19T10:42:00.000Z",
    });
    const live = renderHook(() => useWatcherLive("link-1"));
    expect(live.result.current?.phase).toBe("writing");
    renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const sync = { runtimeGeneration: "runtime-resync", latestSequence: 0 };
    act(() => {
      FakeWebSocket.instances[0]!.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({
          type: "server.welcome",
          protocolVersion: 1,
          snapshot: {
            projects: [],
            conversations: [],
            runs: [],
            providers: [],
            settings: defaultSettings,
            activeProjectId: null,
            activeConversationId: null,
            sync,
          },
          sync,
        }),
      }));
    });
    await waitFor(() => expect(live.result.current).toBeNull());
    resetWatcherLiveStore();
  });

  it("does not poll a non-retryable startup blocker", async () => {
    const getRuntimeConnection = vi.fn().mockResolvedValue({
      unavailable: true,
      code: "prior-runtime-cleanup-unconfirmed",
      retryable: false,
      message:
        "Runtime startup is blocked because prior process cleanup remains unconfirmed. Review Runtime diagnostics in Settings → Help.",
    });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection,
        onRuntimeReady: vi.fn(() => vi.fn()),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const { result } = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(result.current.status).toBe("offline"));
    expect(result.current.error).toContain(
      "prior process cleanup remains unconfirmed",
    );
    expect(getRuntimeConnection).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getRuntimeConnection).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("does not schedule a retry when the runtime reports unavailable after unmount", async () => {
    let resolveConnection: ((value: unknown) => void) | undefined;
    const getRuntimeConnection = vi.fn(() => new Promise((resolve) => {
      resolveConnection = resolve;
    }));
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection,
        onRuntimeReady: vi.fn(() => vi.fn()),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const { unmount } = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(getRuntimeConnection).toHaveBeenCalledTimes(1));
    vi.useFakeTimers();
    unmount();
    await act(async () => {
      resolveConnection?.({
        unavailable: true,
        code: "runtime-starting",
        retryable: true,
        message: "The local service is starting.",
      });
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not lose runtime readiness announced during an in-flight connection attempt", async () => {
    let announceReady: (() => void) | undefined;
    let rejectFirstConnection: ((error: Error) => void) | undefined;
    const getRuntimeConnection = vi.fn()
      .mockImplementationOnce(() => new Promise<never>((_resolve, reject) => {
        rejectFirstConnection = reject;
      }))
      .mockResolvedValue({
        websocketUrl: "ws://127.0.0.1:12345/runtime/test",
      });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection,
        onRuntimeReady: vi.fn((listener: () => void) => {
          announceReady = listener;
          return vi.fn();
        }),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    renderHook(() => useInertiaConnection());
    await waitFor(() => expect(getRuntimeConnection).toHaveBeenCalledTimes(1));

    vi.useFakeTimers();
    announceReady?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(getRuntimeConnection).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectFirstConnection?.(new Error("The local service is unavailable."));
      await Promise.resolve();
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(getRuntimeConnection).toHaveBeenCalledTimes(2);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("retains one startup recovery notice across reconnects and does not recreate it after dismissal", async () => {
    let announceReady: (() => void) | undefined;
    const notice = {
      id: "runtime-1-database-recovery",
      outcome: "created-empty" as const,
      trigger: "primary-corrupt" as const,
      preservedCorruptPrimary: true,
      preservedDatabaseFamilyMembers: 1,
      invalidBackupsSkipped: 1,
      unsupportedBackupsSkipped: 0,
    };
    const getRuntimeConnection = vi.fn()
      .mockResolvedValueOnce({
        websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        databaseRecoveryNotice: notice,
      })
      .mockResolvedValue({
        websocketUrl: "ws://127.0.0.1:12345/runtime/test",
      });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection,
        onRuntimeReady: vi.fn((listener: () => void) => {
          announceReady = listener;
          return vi.fn();
        }),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(hook.result.current.databaseRecoveryNotice)
      .toEqual(notice));

    FakeWebSocket.instances[0]!.close();
    announceReady?.();
    await waitFor(() => expect(getRuntimeConnection).toHaveBeenCalledTimes(2));
    expect(hook.result.current.databaseRecoveryNotice).toEqual(notice);
    act(() => hook.result.current.dismissDatabaseRecoveryNotice());
    expect(hook.result.current.databaseRecoveryNotice).toBeNull();

    FakeWebSocket.instances[1]!.close();
    announceReady?.();
    await waitFor(() => expect(getRuntimeConnection).toHaveBeenCalledTimes(3));
    expect(hook.result.current.databaseRecoveryNotice).toBeNull();
  });

  it("rejects an escaped oversized command without sending or closing", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn(async () => ({
          websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        })),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));

    const command = clientCommandSchema.parse({
      type: "workspace.file.write",
      requestId: "11111111-1111-4111-8111-111111111111",
      payload: {
        projectId: "22222222-2222-4222-8222-222222222222",
        conversationId: "33333333-3333-4333-8333-333333333333",
        path: "src/example.ts",
        authorityRef: "44444444-4444-4444-8444-444444444444",
        expectedDigest: "a".repeat(64),
        content: "\0".repeat(
          Math.min(MAX_WORKSPACE_FILE_EDIT_BYTES, 50_000),
        ),
      },
    });

    await expect(hook.result.current.sendCommand(command))
      .rejects.toThrow("The request is too large to send.");
    expect(FakeWebSocket.instances[0]?.send).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances[0]?.close).not.toHaveBeenCalled();
  });

  it("keeps the socket alive when an idempotent refresh times out", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn(async () => ({
          websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        })),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const firstSocket = FakeWebSocket.instances[0]!;
    vi.useFakeTimers();

    const command = clientCommandSchema.parse({
      type: "database.storage.get",
      requestId: "11111111-1111-4111-8111-111111111111",
    });
    let timeoutError: unknown;
    void hook.result.current.sendCommand(command).catch((error: unknown) => {
      timeoutError = error;
    });
    await vi.advanceTimersByTimeAsync(15_000);

    expect(runtimeCommandDelivery(timeoutError)).toBe("rejected");
    expect(firstSocket.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("keeps a bounded workspace repository scan pending without reconnecting", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn(async () => ({
          websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        })),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    vi.useFakeTimers();

    const command = clientCommandSchema.parse({
      type: "git.workspace.refresh",
      requestId: "11111111-1111-4111-8111-111111111111",
      payload: {
        projectId: "22222222-2222-4222-8222-222222222222",
        conversationId: "33333333-3333-4333-8333-333333333333",
      },
    });
    let timeoutError: unknown;
    void hook.result.current.sendCommand(command).catch((error: unknown) => {
      timeoutError = error;
    });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(timeoutError).toBeUndefined();
    expect(socket.close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(
      WORKSPACE_GIT_REFRESH_REQUEST_TIMEOUT_MS - 15_000,
    );
    expect(runtimeCommandDelivery(timeoutError)).toBe("rejected");
    expect(socket.close).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it.each([
    {
      name: "local Git reads",
      timeoutMs: GIT_READ_REQUEST_TIMEOUT_MS,
      delivery: "rejected" as const,
      command: {
        type: "git.diff",
        requestId: "11111111-1111-4111-8111-111111111111",
        payload: {
          projectId: "22222222-2222-4222-8222-222222222222",
          conversationId: "33333333-3333-4333-8333-333333333333",
          authorityRef: "44444444-4444-4444-8444-444444444444",
        },
      },
    },
    {
      name: "workspace directory reads",
      timeoutMs: WORKSPACE_ENTRY_REQUEST_TIMEOUT_MS,
      delivery: "rejected" as const,
      command: {
        type: "workspace.entries",
        requestId: "11111111-1111-4111-8111-111111111111",
        payload: {
          projectId: "22222222-2222-4222-8222-222222222222",
          conversationId: "33333333-3333-4333-8333-333333333333",
          directory: "src",
        },
      },
    },
    {
      name: "secure workspace reads",
      timeoutMs: WORKSPACE_FILE_REQUEST_TIMEOUT_MS,
      delivery: "rejected" as const,
      command: {
        type: "workspace.file.read",
        requestId: "11111111-1111-4111-8111-111111111111",
        payload: {
          projectId: "22222222-2222-4222-8222-222222222222",
          conversationId: "33333333-3333-4333-8333-333333333333",
          path: "src/example.ts",
        },
      },
    },
    {
      name: "provider workflow reads",
      timeoutMs: AGENT_WORKFLOW_REQUEST_TIMEOUT_MS,
      delivery: "rejected" as const,
      command: {
        type: "agent.workflow.load",
        requestId: "11111111-1111-4111-8111-111111111111",
        payload: {
          conversationId: "33333333-3333-4333-8333-333333333333",
          refresh: true,
        },
      },
    },
    {
      name: "backend compatibility probes",
      timeoutMs: BACKEND_PROFILE_PROBE_REQUEST_TIMEOUT_MS,
      delivery: "ambiguous" as const,
      command: {
        type: "backend.profile.probe",
        requestId: "11111111-1111-4111-8111-111111111111",
        payload: {
          profileId: "custom:test",
          modelIds: ["model-test"],
        },
      },
    },
    {
      name: "backend model discovery",
      timeoutMs: BACKEND_PROFILE_DISCOVERY_REQUEST_TIMEOUT_MS,
      delivery: "rejected" as const,
      command: {
        type: "backend.profile.discover-models",
        requestId: "11111111-1111-4111-8111-111111111111",
        payload: {
          profileId: "custom:test",
        },
      },
    },
  ])("keeps $name pending through its server-side bound", async ({
    timeoutMs,
    delivery,
    command: input,
  }) => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn(async () => ({
          websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        })),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    vi.useFakeTimers();

    const command = clientCommandSchema.parse(input);
    let timeoutError: unknown;
    void hook.result.current.sendCommand(command).catch((error: unknown) => {
      timeoutError = error;
    });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(timeoutError).toBeUndefined();
    expect(socket.close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(timeoutMs - 15_000);
    expect(runtimeCommandDelivery(timeoutError)).toBe(delivery);
    expect(socket.close).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("keeps message delivery pending through the server preparation deadline", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn(async () => ({
          websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        })),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    vi.useFakeTimers();

    const command = clientCommandSchema.parse({
      type: "message.send",
      requestId: "11111111-1111-4111-8111-111111111111",
      payload: {
        conversationId: "22222222-2222-4222-8222-222222222222",
        content: "Inspect the attached document.",
        attachments: [],
      },
    });
    let timeoutError: unknown;
    void hook.result.current.sendCommand(command).catch((error: unknown) => {
      timeoutError = error;
    });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(timeoutError).toBeUndefined();
    expect(socket.close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(
      MESSAGE_SEND_PREPARATION_TIMEOUT_MS - 15_000,
    );
    expect(timeoutError).toBeUndefined();
    expect(socket.close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(
      MESSAGE_SEND_REQUEST_TIMEOUT_MS
        - MESSAGE_SEND_PREPARATION_TIMEOUT_MS,
    );
    expect(runtimeCommandDelivery(timeoutError)).toBe("ambiguous");
    expect(socket.close).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(1);

    const probeRequestId = "44444444-4444-4444-8444-444444444444";
    const probe = hook.result.current.sendCommand(clientCommandSchema.parse({
      type: "database.storage.get",
      requestId: probeRequestId,
    }));
    expect(socket.send).toHaveBeenCalledTimes(2);
    socket.dispatchEvent(new MessageEvent("message", {
      data: JSON.stringify({
        type: "request.ok",
        requestId: probeRequestId,
      }),
    }));
    await expect(probe).resolves.toMatchObject({
      type: "request.ok",
      requestId: probeRequestId,
    });
  });

  it("rehydrates after all in-flight mutations settle past an ambiguous timeout", async () => {
    const getRuntimeConnection = vi.fn(async () => ({
      websocketUrl: "ws://127.0.0.1:12345/runtime/test",
    }));
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getRuntimeConnection },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    vi.useFakeTimers();

    const requestId = "11111111-1111-4111-8111-111111111111";
    const terminalId = "22222222-2222-4222-8222-222222222222";
    let timeoutError: unknown;
    void hook.result.current.sendCommand(clientCommandSchema.parse({
      type: "terminal.input",
      requestId,
      payload: {
        terminalId,
        data: "first",
      },
    })).catch((error: unknown) => {
      timeoutError = error;
    });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(runtimeCommandDelivery(timeoutError)).toBe("ambiguous");
    expect(socket.close).not.toHaveBeenCalled();

    const secondRequestId = "44444444-4444-4444-8444-444444444444";
    const secondMutation = hook.result.current.sendCommand(
      clientCommandSchema.parse({
        type: "terminal.input",
        requestId: secondRequestId,
        payload: {
          terminalId,
          data: "second",
        },
      }),
    );
    socket.dispatchEvent(new MessageEvent("message", {
      data: JSON.stringify({
        type: "request.ok",
        requestId,
      }),
    }));

    expect(socket.close).not.toHaveBeenCalled();
    socket.dispatchEvent(new MessageEvent("message", {
      data: JSON.stringify({
        type: "request.ok",
        requestId: secondRequestId,
      }),
    }));
    await expect(secondMutation).resolves.toMatchObject({
      type: "request.ok",
      requestId: secondRequestId,
    });
    expect(socket.close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(getRuntimeConnection).toHaveBeenCalledTimes(2);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1]?.url)
      .toBe("ws://127.0.0.1:12345/runtime/test");
  });

  it.each([
    {
      type: "duo.dispatch" as const,
      timeoutMs: DUO_DISPATCH_REQUEST_TIMEOUT_MS,
      state: "failed" as const,
    },
    {
      type: "duo.cancel" as const,
      timeoutMs: DUO_CANCEL_REQUEST_TIMEOUT_MS,
      state: "cancelled" as const,
    },
  ])("accepts a slow authoritative $type result within its bounded budget", async ({
    type,
    timeoutMs,
    state,
  }) => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn(async () => ({
          websocketUrl: "ws://127.0.0.1:12345/runtime/test",
        })),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection());
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    vi.useFakeTimers();
    const requestId = type === "duo.dispatch"
      ? "55555555-5555-4555-8555-555555555555"
      : "66666666-6666-4666-8666-666666666666";
    const launchId = "77777777-7777-4777-8777-777777777777";
    const command = clientCommandSchema.parse({
      type,
      requestId,
      payload: { launchId },
    });
    let outcome: ServerEvent | Error | undefined;
    const pending = hook.result.current.sendCommand(command).then(
      (event) => {
        outcome = event;
      },
      (error: unknown) => {
        outcome = error instanceof Error ? error : new Error("Unknown error");
      },
    );

    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(outcome).toBeUndefined();
    expect(socket.close).not.toHaveBeenCalled();

    socket.dispatchEvent(new MessageEvent("message", {
      data: JSON.stringify({
        type: "request.result",
        requestId,
        result: {
          kind: "duo.status",
          launchId,
          state,
          error: state === "failed" ? "Provider start rejected." : null,
          sides: [
            { ordinal: 0, conversationId: null, turnId: null, dispatchState: state === "failed" ? "failed" : "cancelled" },
            { ordinal: 1, conversationId: null, turnId: null, dispatchState: state === "failed" ? "failed" : "cancelled" },
          ],
        },
      }),
    }));
    await pending;

    expect(outcome).toMatchObject({
      type: "request.result",
      requestId,
    });
    expect(socket.close).not.toHaveBeenCalled();
  });
});

describe("todos.updated", () => {
  const todo = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    title: "Clean the downloads folder",
    note: "",
    priority: null,
    dueDate: "2026-10-22",
    dueTime: "15:00",
    projectId: null,
    completedAt: null,
    conversationId: null,
    linkedAt: null,
    createdAt: "2026-10-21T10:00:00.000Z",
    updatedAt: "2026-10-21T10:00:00.000Z",
  };

  async function connectWithTodo(applyTodos?: boolean) {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getRuntimeConnection: vi.fn().mockResolvedValue({ websocketUrl: "ws://127.0.0.1:12345/runtime/test" }),
        onRuntimeReady: vi.fn(() => vi.fn()),
      },
    });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const hook = renderHook(() => useInertiaConnection(applyTodos === undefined ? undefined : { applyTodos }));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    const runtimeGeneration = "runtime-todos";
    const welcome = { runtimeGeneration, latestSequence: 0 };
    act(() => {
      socket.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({
          type: "server.welcome",
          protocolVersion: 1,
          snapshot: {
            projects: [], conversations: [], runs: [], providers: [], settings: defaultSettings,
            activeProjectId: null, activeConversationId: null, todos: [], sync: welcome,
          },
          sync: welcome,
        }),
      }));
      socket.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({ type: "runtime.sync.completed", sync: welcome }),
      }));
    });
    await waitFor(() => expect(hook.result.current.status).toBe("online"));
    const initial = hook.result.current.snapshot;
    const delivered = vi.fn();
    hook.result.current.subscribe(delivered);
    act(() => {
      socket.dispatchEvent(new MessageEvent("message", {
        data: JSON.stringify({
          type: "runtime.event",
          sync: { runtimeGeneration, latestSequence: 1 },
          scope: { kind: "shell" },
          event: { type: "todos.updated", todos: [todo] },
        }),
      }));
    });
    await waitFor(() => expect(delivered).toHaveBeenCalledWith({ type: "todos.updated", todos: [todo] }));
    return { hook, initial };
  }

  it("replaces the snapshot's tasks in the main window", async () => {
    const { hook, initial } = await connectWithTodo();
    expect(hook.result.current.snapshot?.todos).toEqual([todo]);
    expect(hook.result.current.snapshot?.conversations).toBe(initial?.conversations);
  });

  it("leaves a detached chat window's snapshot alone", async () => {
    const { hook, initial } = await connectWithTodo(false);
    expect(hook.result.current.snapshot).toBe(initial);
    expect(hook.result.current.snapshot?.todos).toEqual([]);
  });
});
