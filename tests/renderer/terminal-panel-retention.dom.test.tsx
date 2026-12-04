import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TerminalPanel } from "../../src/renderer/src/components/TerminalPanel";
import type { ClientCommand, ServerEvent } from "../../src/shared/contracts";
import { readSourceText } from "../helpers/source-text";

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class { fit(): void {} },
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options = { fontSize: 13, theme: {} };
    loadAddon(): void {}
    registerLinkProvider(): { dispose: () => void } { return { dispose: () => undefined }; }
    onSelectionChange(): { dispose: () => void } { return { dispose: () => undefined }; }
    attachCustomKeyEventHandler(): void {}
    open(container: HTMLElement): void {
      container.append(document.createElement("textarea"));
    }
    focus(): void {}
    onData(): { dispose: () => void } {
      return { dispose: () => undefined };
    }
    clear(): void {}
    writeln(): void {}
    write(): void {}
    dispose(): void {}
  },
}));

class TestResizeObserver implements ResizeObserver {
  readonly root = null;
  readonly thresholds = [];
  disconnect(): void {}
  observe(): void {}
  unobserve(): void {}
  takeRecords(): ResizeObserverEntry[] { return []; }
}

const projectId = "11111111-1111-4111-8111-111111111111";
const firstConversationId = "22222222-2222-4222-8222-222222222222";
const secondConversationId = "33333333-3333-4333-8333-333333333333";
const firstTerminalId = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  window.sessionStorage.clear();
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    media: "",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

describe("TerminalPanel retained ownership", () => {
  it("navigates terminal tabs with arrows, Home and End and closes with Delete", async () => {
    const terminalIds = [firstTerminalId, "44444444-4444-4444-8444-444444444445"];
    window.sessionStorage.setItem(
      `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`,
      JSON.stringify(terminalIds),
    );
    const sendCommand = vi.fn(async (command: ClientCommand): Promise<ServerEvent> =>
      command.type === "terminal.attach"
        ? { type: "terminal.created", requestId: command.requestId, terminalId: command.payload.terminalId }
        : { type: "request.ok", requestId: command.requestId });
    render(<TerminalPanel projectId={projectId} conversationId={firstConversationId}
      projectName="Inertia" status="online" fontSize={13} theme="dark" visible
      sendCommand={sendCommand} subscribe={() => () => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(document.querySelectorAll('[data-terminal-state="ready"]')).toHaveLength(2));
    const [first, second] = screen.getAllByRole("tab");
    expect(first).toHaveAttribute("tabindex", "0");
    expect(second).toHaveAttribute("tabindex", "-1");
    first!.focus();
    fireEvent.keyDown(first!, { key: "ArrowRight" });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(second!, { key: "ArrowRight" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first!, { key: "End" });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second!, { key: "Home" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first!, { key: "Delete" });
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("tabindex", "0");
    expect(sendCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "terminal.close", payload: expect.objectContaining({ terminalId: firstTerminalId }),
    }));
  });

  it("marks a lone unsplit terminal as single so the dock floats its actions, and two terminals or a split as tabs", async () => {
    window.sessionStorage.setItem(
      `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`,
      JSON.stringify([firstTerminalId]),
    );
    const sendCommand = vi.fn(async (command: ClientCommand): Promise<ServerEvent> =>
      command.type === "terminal.attach"
        ? { type: "terminal.created", requestId: command.requestId, terminalId: command.payload.terminalId }
        : command.type === "terminal.create"
          ? { type: "terminal.created", requestId: command.requestId, terminalId: "44444444-4444-4444-8444-444444444447" }
          : { type: "request.ok", requestId: command.requestId });
    render(<TerminalPanel projectId={projectId} conversationId={firstConversationId}
      projectName="Inertia" status="online" fontSize={13} theme="dark" visible
      sendCommand={sendCommand} subscribe={() => () => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(document.querySelectorAll('[data-terminal-state="ready"]')).toHaveLength(1));
    const host = document.querySelector<HTMLElement>(".terminal-tabs-panel")!;
    expect(host).toHaveAttribute("data-terminal-layout", "single");
    expect(screen.getByRole("button", { name: "New terminal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide terminal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fit terminal" }).closest(".terminal-tabbar")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New terminal" }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    expect(host).toHaveAttribute("data-terminal-layout", "tabs");
    fireEvent.click(screen.getByRole("button", { name: `Close ${screen.getAllByRole("tab")[1]!.textContent}` }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    expect(host).toHaveAttribute("data-terminal-layout", "single");
    fireEvent.click(screen.getByRole("button", { name: "Split terminals" }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    expect(host).toHaveAttribute("data-terminal-layout", "tabs");
  });

  it("keeps a lone terminal's tab in the accessibility tree while the dock hides it visually", async () => {
    window.sessionStorage.setItem(
      `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`,
      JSON.stringify([firstTerminalId]),
    );
    const style = document.createElement("style");
    style.textContent = readSourceText("src/renderer/src/components/terminal-dock.css");
    document.head.append(style);
    try {
      const sendCommand = vi.fn(async (command: ClientCommand): Promise<ServerEvent> =>
        command.type === "terminal.attach"
          ? { type: "terminal.created", requestId: command.requestId, terminalId: command.payload.terminalId }
          : { type: "request.ok", requestId: command.requestId });
      render(<div className="terminal-dock"><TerminalPanel projectId={projectId} conversationId={firstConversationId}
        projectName="Inertia" status="online" fontSize={13} theme="dark" visible
        sendCommand={sendCommand} subscribe={() => () => undefined} onClose={() => undefined} /></div>);
      await waitFor(() => expect(document.querySelectorAll('[data-terminal-state="ready"]')).toHaveLength(1));
      expect(document.querySelector(".terminal-tabs-panel")).toHaveAttribute("data-terminal-layout", "single");
      const tablist = screen.getByRole("tablist", { name: "Terminals" });
      const tab = screen.getByRole("tab", { name: "Terminal 1" });
      expect(tablist).toContainElement(tab);
      expect(getComputedStyle(tab).display).not.toBe("none");
      expect(getComputedStyle(tab).position).toBe("absolute");
      expect(tab).toHaveAccessibleDescription("Terminal 1 · Inertia");
    } finally {
      style.remove();
    }
  });

  it("scrolls the session strip with the wheel and fades the edge that hides sessions", async () => {
    window.sessionStorage.setItem(
      `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`,
      JSON.stringify([firstTerminalId, "44444444-4444-4444-8444-444444444446"]),
    );
    const sendCommand = vi.fn(async (command: ClientCommand): Promise<ServerEvent> =>
      command.type === "terminal.attach"
        ? { type: "terminal.created", requestId: command.requestId, terminalId: command.payload.terminalId }
        : { type: "request.ok", requestId: command.requestId });
    render(<TerminalPanel projectId={projectId} conversationId={firstConversationId}
      projectName="Inertia" status="online" fontSize={13} theme="dark" visible
      sendCommand={sendCommand} subscribe={() => () => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    const strip = screen.getByRole("tablist", { name: "Terminals" });
    Object.defineProperty(strip, "clientWidth", { configurable: true, value: 120 });
    Object.defineProperty(strip, "scrollWidth", { configurable: true, value: 300 });
    fireEvent.wheel(strip, { deltaY: 40 });
    expect(strip.scrollLeft).toBe(40);
    fireEvent.scroll(strip);
    expect(strip).toHaveAttribute("data-overflow-start");
    expect(strip).toHaveAttribute("data-overflow-end");
  });

  it("persists the live capability when Strict Mode replays initialization", async () => {
    let sequence = 0;
    const createdIds = [
      "45444444-4444-4444-8444-444444444441",
      "45444444-4444-4444-8444-444444444442",
    ];
    const sendCommand = vi.fn(async (sent: ClientCommand): Promise<ServerEvent> => {
      if (sent.type === "terminal.create") {
        return {
          type: "terminal.created",
          requestId: sent.requestId,
          terminalId: createdIds[Math.min(sequence++, createdIds.length - 1)]!,
        };
      }
      if (sent.type === "terminal.attach") {
        return {
          type: "terminal.created",
          requestId: sent.requestId,
          terminalId: sent.payload.terminalId,
        };
      }
      return { type: "request.ok", requestId: sent.requestId };
    });
    const storageKey = `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`;

    const panel = (
      <StrictMode>
        <TerminalPanel
          projectId={projectId}
          conversationId={firstConversationId}
          projectName="Inertia"
          status="online"
          fontSize={13}
          theme="dark"
          visible
          sendCommand={sendCommand}
          subscribe={() => () => undefined}
          onClose={() => undefined}
        />
      </StrictMode>
    );
    const firstView = render(panel);

    await waitFor(() => expect(document.querySelector(".terminal-panel"))
      .toHaveAttribute("data-terminal-state", "ready"));
    const terminalId = document.querySelector(".terminal-panel")
      ?.getAttribute("data-terminal-id");
    expect(terminalId).toBeTruthy();
    expect(window.sessionStorage.getItem(storageKey))
      .toBe(JSON.stringify([terminalId]));

    firstView.unmount();
    sendCommand.mockClear();
    render(panel);

    await waitFor(() => expect(sendCommand.mock.calls.some(
      ([sent]) => sent.type === "terminal.attach",
    )).toBe(true));
    expect(sendCommand.mock.calls.filter(
      ([sent]) => sent.type === "terminal.attach",
    ).every(([sent]) => (
      sent.type === "terminal.attach" && sent.payload.terminalId === terminalId
    ))).toBe(true);
    expect(sendCommand.mock.calls.some(
      ([sent]) => sent.type === "terminal.create",
    )).toBe(false);
  });

  it("closes a delayed creation when the user explicitly removed its tab", async () => {
    let resolveCreate!: (event: ServerEvent) => void;
    const create = new Promise<ServerEvent>((resolve) => {
      resolveCreate = resolve;
    });
    const sendCommand = vi.fn((sent: ClientCommand): Promise<ServerEvent> => (
      sent.type === "terminal.create"
        ? create
        : Promise.resolve({ type: "request.ok", requestId: sent.requestId })
    ));
    function Harness(): React.JSX.Element {
      const [visible, setVisible] = useState(true);
      return <TerminalPanel
        projectId={projectId}
        conversationId={firstConversationId}
        projectName="Inertia"
        status="online"
        fontSize={13}
        theme="dark"
        visible={visible}
        sendCommand={sendCommand}
        subscribe={() => () => undefined}
        onClose={() => setVisible(false)}
      />;
    }
    render(<Harness />);
    await waitFor(() => expect(sendCommand.mock.calls.some(
      ([sent]) => sent.type === "terminal.create",
    )).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Close Terminal 1" }));
    await act(async () => resolveCreate({
      type: "terminal.created",
      requestId: crypto.randomUUID(),
      terminalId: firstTerminalId,
    }));

    await waitFor(() => expect(sendCommand.mock.calls.some(([sent]) => (
      sent.type === "terminal.close"
      && sent.payload.terminalId === firstTerminalId
    ))).toBe(true));
    expect(sendCommand.mock.calls.some(([sent]) => (
      sent.type === "terminal.detach"
      && sent.payload.terminalId === firstTerminalId
    ))).toBe(false);
    expect(window.sessionStorage.getItem(
      `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`,
    )).toBeNull();
  });

  it("detaches on scope navigation and reattaches the persisted capability", async () => {
    let created = 0;
    const sendCommand = vi.fn(async (sent: ClientCommand): Promise<ServerEvent> => {
      if (sent.type === "terminal.create") {
        created += 1;
        return {
          type: "terminal.created",
          requestId: sent.requestId,
          terminalId: created === 1
            ? firstTerminalId
            : "55555555-5555-4555-8555-555555555555",
        };
      }
      if (sent.type === "terminal.attach") {
        return {
          type: "terminal.created",
          requestId: sent.requestId,
          terminalId: sent.payload.terminalId,
        };
      }
      return { type: "request.ok", requestId: sent.requestId };
    });
    const props = {
      projectId,
      projectName: "Inertia",
      status: "online" as const,
      fontSize: 13,
      theme: "dark" as const,
      visible: true,
      sendCommand,
      subscribe: () => () => undefined,
      onClose: () => undefined,
    };
    const view = render(
      <TerminalPanel {...props} conversationId={firstConversationId} />,
    );
    await waitFor(() => expect(document.querySelector(".terminal-panel"))
      .toHaveAttribute("data-terminal-id", firstTerminalId));

    view.rerender(
      <TerminalPanel {...props} conversationId={secondConversationId} />,
    );
    await waitFor(() => expect(sendCommand.mock.calls.some(([sent]) => (
      sent.type === "terminal.detach"
      && sent.payload.terminalId === firstTerminalId
    ))).toBe(true));
    view.rerender(
      <TerminalPanel {...props} conversationId={firstConversationId} />,
    );
    await waitFor(() => expect(sendCommand.mock.calls.some(([sent]) => (
      sent.type === "terminal.attach"
      && sent.payload.terminalId === firstTerminalId
    ))).toBe(true));
  });

  it("closes a superseded late creation instead of replacing the visible shell", async () => {
    const oldTerminalId = firstTerminalId;
    const currentTerminalId = "55555555-5555-4555-8555-555555555555";
    let firstScopeCreation = true;
    let resolveOld!: (event: ServerEvent) => void;
    const oldCreation = new Promise<ServerEvent>((resolve) => {
      resolveOld = resolve;
    });
    const sendCommand = vi.fn((sent: ClientCommand): Promise<ServerEvent> => {
      if (sent.type === "terminal.create") {
        if (
          sent.payload.conversationId === firstConversationId
          && firstScopeCreation
        ) {
          firstScopeCreation = false;
          return oldCreation;
        }
        return Promise.resolve({
          type: "terminal.created",
          requestId: sent.requestId,
          terminalId: currentTerminalId,
        });
      }
      return Promise.resolve({ type: "request.ok", requestId: sent.requestId });
    });
    const props = {
      projectId,
      projectName: "Inertia",
      status: "online" as const,
      fontSize: 13,
      theme: "dark" as const,
      visible: true,
      sendCommand,
      subscribe: () => () => undefined,
      onClose: () => undefined,
    };
    const view = render(
      <TerminalPanel {...props} conversationId={firstConversationId} />,
    );
    await waitFor(() => expect(sendCommand.mock.calls.some(([sent]) => (
      sent.type === "terminal.create"
      && sent.payload.conversationId === firstConversationId
    ))).toBe(true));
    view.rerender(
      <TerminalPanel {...props} conversationId={secondConversationId} />,
    );
    view.rerender(
      <TerminalPanel {...props} conversationId={firstConversationId} />,
    );
    await waitFor(() => expect(document.querySelector(".terminal-panel"))
      .toHaveAttribute("data-terminal-id", currentTerminalId));

    await act(async () => resolveOld({
      type: "terminal.created",
      requestId: crypto.randomUUID(),
      terminalId: oldTerminalId,
    }));
    await waitFor(() => expect(sendCommand.mock.calls.some(([sent]) => (
      sent.type === "terminal.close"
      && sent.payload.terminalId === oldTerminalId
    ))).toBe(true));
    expect(window.sessionStorage.getItem(
      `inertia:terminal-sessions:v1:${projectId}:${firstConversationId}`,
    )).toBe(JSON.stringify([currentTerminalId]));
  });
});
