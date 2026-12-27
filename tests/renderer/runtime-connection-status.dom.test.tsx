import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  connectionToastError,
  RUNTIME_RECONNECTING_NOTICE_DELAY_MS,
  RuntimeConnectionFallback,
  RuntimeConnectionProvider,
  RuntimeConnectionStatus,
} from "../../src/renderer/src/components/RuntimeConnectionStatus";
import { StatusSurface, StatusSurfaceProvider } from "../../src/renderer/src/components/status-surface/StatusSurface";
import type { InertiaConnection } from "../../src/renderer/src/hooks/useInertiaConnection";
import { statusPanel } from "./support/status-surface";

type NoticeConnection = Pick<InertiaConnection, "status" | "snapshot" | "runtimeStopped" | "restartRuntime">;

const restartableMessage = "The local service stopped. Restart it to continue.";
const blockedMessage = "Runtime startup is blocked because prior process cleanup remains unconfirmed. "
  + "Review Runtime diagnostics in Settings → Help.";

function connection(update: Partial<NoticeConnection> = {}): NoticeConnection {
  return {
    status: "online",
    snapshot: {} as NonNullable<InertiaConnection["snapshot"]>,
    runtimeStopped: null,
    restartRuntime: vi.fn(async () => undefined),
    ...update,
  };
}

function Chat({ name }: { name: string }): React.JSX.Element {
  return (
    <section className="chat-workspace" aria-label={name}>
      <StatusSurfaceProvider scope={name}>
        <RuntimeConnectionStatus />
        <div className="composer-region">
          <StatusSurface onReturnFocus={() => screen.getByRole("textbox", { name: `${name} message` }).focus()} />
        </div>
        <textarea aria-label={`${name} message`} />
      </StatusSurfaceProvider>
    </section>
  );
}

function App({
  state,
  chat = "shown",
  covered = false,
}: {
  state: NoticeConnection;
  chat?: "shown" | "split" | "none";
  covered?: boolean;
}): React.JSX.Element {
  return (
    <RuntimeConnectionProvider connection={state}>
      <main inert={covered ? true : undefined}>
        {chat !== "none" && <Chat name="Chat" />}
        {chat === "split" && <Chat name="Second chat" />}
      </main>
      <RuntimeConnectionFallback />
    </RuntimeConnectionProvider>
  );
}

const rendering = new Map<Element, IntersectionObserverCallback>();

class RenderingObserver {
  private readonly targets = new Set<Element>();
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element): void {
    this.targets.add(target);
    rendering.set(target, this.callback);
  }
  disconnect(): void {
    for (const target of this.targets) rendering.delete(target);
    this.targets.clear();
  }
}

function setRendered(target: Element, rendered: boolean): void {
  const callback = rendering.get(target);
  if (!callback) throw new Error("the chat's status surface is not being observed");
  act(() => callback([{ target, isIntersecting: rendered } as IntersectionObserverEntry], {} as IntersectionObserver));
}

function chatSurface(name = "Chat"): HTMLElement {
  return screen.getByRole("region", { name }).querySelector<HTMLElement>("[data-status-surface]")!;
}

function items(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".status-item")];
}

function onlyItem(): HTMLElement {
  expect(items()).toHaveLength(1);
  return items()[0]!;
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", RenderingObserver);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  rendering.clear();
});

describe("runtime connection status", () => {
  it("stays out of the way while the local service is online or first starting", () => {
    const view = render(<App state={connection()} />);
    expect(items()).toEqual([]);
    view.rerender(<App state={connection({ status: "connecting", snapshot: null })} />);
    expect(items()).toEqual([]);
    view.rerender(<App state={connection({ status: "connecting", snapshot: null })} chat="none" />);
    expect(items()).toEqual([]);
    expect(document.querySelector(".status-surface-floating")).toBeNull();
  });

  it("says it is reconnecting only after a brief disconnect has lasted, and leaves when online", () => {
    vi.useFakeTimers();
    const view = render(<App state={connection({ status: "offline" })} />);
    expect(items()).toEqual([]);

    act(() => { vi.advanceTimersByTime(RUNTIME_RECONNECTING_NOTICE_DELAY_MS); });
    const item = onlyItem();
    expect(item).toHaveTextContent(/^Reconnecting to the local service$/u);
    expect(item).toHaveAttribute("data-status-kind", "connection");
    expect(item).toHaveAttribute("data-status-tone", "neutral");
    expect(item).toHaveAttribute("data-connection-status", "offline");
    expect(item).toHaveAttribute("aria-busy", "true");
    expect(within(item).queryByRole("button")).toBeNull();
    expect(document.querySelector('[data-status-surface] [aria-live="polite"]')).toHaveTextContent("Reconnecting to the local service");

    view.rerender(<App state={connection({ status: "online" })} />);
    expect(items()).toEqual([]);
  });

  it("offers one Restart action when the local service stopped and can be restarted", async () => {
    let finishRestart!: () => void;
    const restartRuntime = vi.fn(async () => await new Promise<void>((resolve) => { finishRestart = resolve; }));
    render(<App state={connection({
      status: "offline",
      runtimeStopped: { restartable: true, message: restartableMessage },
      restartRuntime,
    })} />);

    const item = onlyItem();
    expect(item).toHaveTextContent(/^The local service stoppedRestart$/u);
    expect(item).toHaveAttribute("data-status-tone", "danger");
    const restart = within(item).getByRole("button", { name: "Restart" });
    expect(restart).toHaveAttribute("data-emphasis", "primary");
    fireEvent.click(restart);
    expect(restart).toHaveTextContent("Restarting…");
    expect(restart).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(restart);
    expect(restartRuntime).toHaveBeenCalledOnce();
    await act(async () => { finishRestart(); });
    expect(restart).toHaveTextContent("Restart");
    expect(restart).not.toHaveAttribute("aria-disabled");
  });

  it("moves focus to the message box instead of losing it when Restart leaves", () => {
    const restartRuntime = vi.fn(async () => await new Promise<void>(() => undefined));
    const view = render(<App state={connection({
      status: "offline",
      runtimeStopped: { restartable: true, message: restartableMessage },
      restartRuntime,
    })} />);
    const restart = screen.getByRole("button", { name: "Restart" });
    restart.focus();
    fireEvent.click(restart);
    expect(restart).toHaveFocus();
    view.rerender(<App state={connection({ status: "connecting", runtimeStopped: null, restartRuntime })} />);
    expect(items()).toEqual([]);
    expect(screen.getByRole("textbox", { name: "Chat message" })).toHaveFocus();
  });

  it("shows the runtime's own message in full, with no Restart, when the app cannot restart the local service", () => {
    render(<App state={connection({
      status: "offline",
      snapshot: null,
      runtimeStopped: { restartable: false, message: blockedMessage },
    })} />);

    const item = onlyItem();
    expect(item).toHaveAccessibleName("Local service unavailable");
    expect(item).toHaveAttribute("data-status-form", "panel");
    expect(statusPanel()).toHaveTextContent(blockedMessage);
    expect(within(item).queryByRole("button", { name: /Restart/u })).toBeNull();
    expect(document.querySelector('[data-status-surface] [aria-live="polite"]'))
      .toHaveTextContent(`Local service unavailable. ${blockedMessage}`);
  });

  it("is presented once: by the chat that is on screen, or floating over the app when no chat shows it", () => {
    const stopped = connection({ status: "offline", runtimeStopped: { restartable: true, message: restartableMessage } });
    const view = render(<App state={stopped} />);
    expect(onlyItem().closest(".chat-workspace")).not.toBeNull();
    expect(document.querySelector(".status-surface-floating")).toBeNull();

    view.rerender(<App state={stopped} chat="none" />);
    expect(onlyItem().closest(".status-surface-floating")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(stopped.restartRuntime).toHaveBeenCalledOnce();

    view.rerender(<App state={stopped} />);
    expect(onlyItem().closest(".chat-workspace")).not.toBeNull();
    expect(document.querySelector(".status-surface-floating")).toBeNull();
  });

  it("floats over the app while the chat's own surface is not rendered, however it was hidden", () => {
    const stopped = connection({ status: "offline", runtimeStopped: { restartable: true, message: restartableMessage } });
    render(<App state={stopped} />);
    expect(rendering.has(chatSurface())).toBe(true);

    setRendered(chatSurface(), false);
    expect(document.querySelector(".status-surface-floating .status-item")).toHaveTextContent("The local service stopped");
    setRendered(chatSurface(), true);
    expect(document.querySelector(".status-surface-floating")).toBeNull();
    expect(onlyItem().closest(".chat-workspace")).not.toBeNull();
  });

  it("floats over the app while something covers the chat and makes it inert", async () => {
    const stopped = connection({ status: "offline", runtimeStopped: { restartable: true, message: restartableMessage } });
    const view = render(<App state={stopped} />);
    view.rerender(<App state={stopped} covered />);
    await waitFor(() => expect(document.querySelector(".status-surface-floating .status-item"))
      .toHaveTextContent("The local service stopped"));
    view.rerender(<App state={stopped} />);
    await waitFor(() => expect(document.querySelector(".status-surface-floating")).toBeNull());
  });

  it("knows a chat presents it from the chat's status surface alone, adding nothing to the composer region", () => {
    render(<App state={connection({ status: "offline", runtimeStopped: { restartable: true, message: restartableMessage } })} />);
    const region = document.querySelector(".composer-region")!;
    expect([...region.children]).toEqual([chatSurface()]);
    expect(document.querySelector("[data-connection-presenter]")).toBeNull();
  });

  it("shares one restart between every chat on screen", async () => {
    let finishRestart!: () => void;
    const restartRuntime = vi.fn(async () => await new Promise<void>((resolve) => { finishRestart = resolve; }));
    render(<App chat="split" state={connection({
      status: "offline",
      runtimeStopped: { restartable: true, message: restartableMessage },
      restartRuntime,
    })} />);
    expect(items()).toHaveLength(2);
    expect(document.querySelector(".status-surface-floating")).toBeNull();
    const [first, second] = screen.getAllByRole("button", { name: "Restart" });

    fireEvent.click(first!);
    for (const button of [first!, second!]) {
      expect(button).toHaveTextContent("Restarting…");
      expect(button).toHaveAttribute("aria-disabled", "true");
    }
    expect(items().map((item) => item.getAttribute("aria-busy"))).toEqual(["true", "true"]);
    fireEvent.click(second!);
    expect(restartRuntime).toHaveBeenCalledOnce();

    await act(async () => { finishRestart(); });
    for (const button of [first!, second!]) {
      expect(button).toHaveTextContent("Restart");
      expect(button).not.toHaveAttribute("aria-disabled");
    }
  });

  it("keeps presenting in the pane that is still rendered when the other is not", () => {
    render(<App chat="split" state={connection({ status: "offline", runtimeStopped: { restartable: true, message: restartableMessage } })} />);
    setRendered(chatSurface("Second chat"), false);
    expect(document.querySelector(".status-surface-floating")).toBeNull();
    setRendered(chatSurface(), false);
    expect(document.querySelector(".status-surface-floating .status-item")).not.toBeNull();
  });
});

describe("runtime connection toast", () => {
  const stoppedWith = (message: string, error: string | null) => ({
    status: "offline" as const,
    snapshot: {} as NonNullable<InertiaConnection["snapshot"]>,
    runtimeStopped: { restartable: false, message },
    error,
  });

  it("leaves a stopped-service message to the status that already shows it", () => {
    expect(connectionToastError(stoppedWith(blockedMessage, blockedMessage))).toBeNull();
    expect(connectionToastError({
      ...stoppedWith(restartableMessage, restartableMessage),
      runtimeStopped: { restartable: true, message: restartableMessage },
    })).toBeNull();
  });

  it("still shows a different connection error while the service is stopped", () => {
    expect(connectionToastError(stoppedWith(blockedMessage, "The local service could not be restarted.")))
      .toBe("The local service could not be restarted.");
  });

  it("shows only the status while reconnecting to the local service", () => {
    expect(connectionToastError({
      status: "offline",
      snapshot: {} as NonNullable<InertiaConnection["snapshot"]>,
      runtimeStopped: null,
      error: "The local service is restarting. Try again in a moment.",
    })).toBeNull();
  });

  it("keeps the toast when no status covers the error", () => {
    expect(connectionToastError({
      status: "connecting", snapshot: null, runtimeStopped: null,
      error: "The local service is starting. Try again in a moment.",
    })).toBe("The local service is starting. Try again in a moment.");
    expect(connectionToastError({
      status: "online",
      snapshot: {} as NonNullable<InertiaConnection["snapshot"]>,
      runtimeStopped: null,
      error: "Inertia could not apply a response from its local service.",
    })).toBe("Inertia could not apply a response from its local service.");
  });
});
