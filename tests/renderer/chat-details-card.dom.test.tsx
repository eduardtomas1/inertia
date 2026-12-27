import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useLayoutEffect, type ComponentProps } from "react";
import type { ArchivedDelegatedChild, GitStatusSnapshot, ThreadUsageSnapshot } from "../../src/shared/contracts";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { UsageIndicator } from "../../src/renderer/src/components/UsageIndicator";
import { WorkspaceHeader } from "../../src/renderer/src/components/WorkspaceHeader";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import {
  CHAT_DETAILS_STORAGE_KEY,
  resetChatDetailsStateForTests,
} from "../../src/renderer/src/components/workspace-header/details/chatDetailsState";
import { resolveChatDetailsMode } from "../../src/renderer/src/components/workspace-header/details/chatDetailsPlacement";
import { isChatDetailsShortcut } from "../../src/renderer/src/components/workspace-header/details/ChatDetails";
import type { EnvironmentUsageSummary } from "../../src/renderer/src/utils/environmentSummary";
import { chatDetailsMetersModel } from "../../src/renderer/src/utils/chatDetailsMeters";
import { contextUsageDisplayValue } from "../../src/renderer/src/utils/usageDisplay";
import { conversation } from "./composer-fixtures";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PARENT, agentId, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";

type HeaderProps = ComponentProps<typeof WorkspaceHeader>;

function rendererCss(path: string): string {
  return readFileSync(join(process.cwd(), "src/renderer/src", path), "utf8").replaceAll("\r\n", "\n");
}

const chat = { ...conversation(PARENT), title: "Release review" };
const otherChat = conversation("40000000-0000-4000-8000-000000000000");

function props(overrides: Partial<HeaderProps> = {}): HeaderProps {
  return {
    project: {
      id: "11111111-1111-4111-8111-111111111111", name: "Studio", path: "/studio",
      normalizedPath: "/studio", repositoryIdentity: null, repositoryRoot: null,
      repositoryRelativePath: "", groupingMode: null, gitRepositoryLimit: 64,
      color: "#6366f1", status: "ready", createdAt: "2026-09-09T00:00:00.000Z",
      updatedAt: "2026-09-09T00:00:00.000Z",
    },
    conversation: chat, view: "workspace", checkoutPath: "/home/me/pcetomas",
    sidebarCollapsed: false, gitStatus: null, branches: [], actions: [], busy: false,
    onOpenSidebar: vi.fn(), onOpenSettings: vi.fn(), onCloseSettings: vi.fn(),
    onOpenFolder: vi.fn(), onRevealFolder: vi.fn(), onOpenFiles: vi.fn(),
    onRefreshBranches: vi.fn(), onSwitchBranch: vi.fn(),
    onCreateBranch: vi.fn(), onCreateConversationOnBranch: vi.fn(),
    onCreateConversationInWorktree: vi.fn(), onCreateConversationInIsolatedWorktree: vi.fn(),
    onCommit: vi.fn(), onOpenPullRequest: vi.fn(), onPull: vi.fn(), onPush: vi.fn(),
    onRunAction: vi.fn(),
    ...overrides,
  };
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function frame(header: HeaderProps) {
  return render(
    <div className="workspace-frame">
      <WorkspaceHeader {...header} />
      <div className="workspace-body">
        <div className="workspace-chat-column" style={{ "--transcript-max-width": "720px" } as React.CSSProperties}>
          <main className="chat-workspace"><div className="message-scroll" style={{ paddingLeft: "88px" }} /></main>
        </div>
      </div>
    </div>,
  );
}

function mockLayout(columnWidth: number, columnHeight = 800, frameWidth = 1600, chatHeight = columnHeight): void {
  vi.restoreAllMocks();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("workspace-frame")) return rect(280, 0, frameWidth, 900);
    if (this.classList.contains("workspace-header")) return rect(280, 0, columnWidth + 120, 48);
    if (this.classList.contains("workspace-chat-column")) return rect(280, 49, columnWidth, columnHeight);
    if (this.classList.contains("chat-workspace")) return rect(280, 49, columnWidth, chatHeight);
    return rect(0, 0, 0, 0);
  });
}

async function toggleButton(): Promise<HTMLElement> {
  return screen.findByRole("button", { name: "Toggle chat details" });
}

// These load on demand; a first load inside a test can outlast its one-second wait on a slow runner.
beforeAll(async () => {
  await Promise.all([
    import("../../src/renderer/src/components/workspace-header/WorkspaceHeaderActions"),
    import("../../src/renderer/src/components/workspace-header/details/ChatDetails"),
    import("../../src/renderer/src/components/workspace-header/details/ChatDetailsCard"),
  ]);
});

beforeEach(() => {
  window.localStorage.clear();
  resetChatDetailsStateForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("chat details placement", () => {
  it("docks beside a transcript that keeps its minimum width, otherwise anchors a popover", () => {
    const lane = { padding: 88, minWidth: 640, height: 800 };
    expect(resolveChatDetailsMode(null)).toBe("popover");
    expect(resolveChatDetailsMode({ ...lane, width: 280 + 12 + 32 + 88 + 640 })).toBe("docked");
    expect(resolveChatDetailsMode({ ...lane, width: 280 + 12 + 32 + 88 + 639 })).toBe("popover");
    expect(resolveChatDetailsMode({ ...lane, width: 1600, height: 184 })).toBe("docked");
    expect(resolveChatDetailsMode({ ...lane, width: 1600, height: 183 })).toBe("popover");
  });

  it("recognises Mod+Shift+B only with the platform modifier", () => {
    const base = { key: "B", code: "KeyB", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, isComposing: false };
    expect(isChatDetailsShortcut(base, false)).toBe(true);
    expect(isChatDetailsShortcut({ ...base, key: "ü" }, false)).toBe(true);
    expect(isChatDetailsShortcut(base, true)).toBe(false);
    expect(isChatDetailsShortcut({ ...base, ctrlKey: false, metaKey: true }, true)).toBe(true);
    expect(isChatDetailsShortcut({ ...base, shiftKey: false }, false)).toBe(false);
    expect(isChatDetailsShortcut({ ...base, altKey: true }, false)).toBe(false);
    expect(isChatDetailsShortcut({ ...base, code: "KeyN", key: "n" }, false)).toBe(false);
  });
});

describe("chat details toggle", () => {
  it("sits at the end of the header actions only for a saved chat in the workspace", async () => {
    const view = render(<WorkspaceHeader {...props()} />);
    const toggle = await toggleButton();
    expect(toggle).toHaveClass("corner-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.querySelector(".lucide-square-menu")).not.toBeNull();
    expect(toggle.closest("[data-chat-header-actions]")).not.toBeNull();
    view.rerender(<WorkspaceHeader {...props({ view: "tasks" })} />);
    expect(screen.queryByRole("button", { name: "Toggle chat details" })).toBeNull();
    view.rerender(<WorkspaceHeader {...props({ conversation: null })} />);
    expect(screen.queryByRole("button", { name: "Toggle chat details" })).toBeNull();
    view.rerender(<WorkspaceHeader {...props({ isServerConversation: false })} />);
    expect(screen.queryByRole("button", { name: "Toggle chat details" })).toBeNull();
  });

  it("opens a focused popover with the workspace and lineage, and Escape closes it back to the toggle", async () => {
    const user = userEvent.setup();
    const openAgent = vi.fn<OpenDelegatedAgent>();
    const onOpenFolder = vi.fn();
    const onOpenInEditor = vi.fn();
    const onAddAction = vi.fn();
    render(<WorkspaceHeader {...props({
      preferredEditor: "vscode", onOpenFolder, onOpenInEditor, onAddAction,
      details: { conversations: [parentShell, child(1), child(2, { latestTurn: turn("running", minutesAgo(4)) })], openAgent },
    })} />);
    const toggle = await toggleButton();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const card = screen.getByRole("dialog", { name: "Chat details" });
    expect(card).toHaveAttribute("data-chat-details-placement", "popover");
    expect(card).toHaveFocus();
    const workspace = await within(card).findByRole("region", { name: "Workspace" });
    expect(within(workspace).getByText("pcetomas")).toBeVisible();
    await user.click(within(workspace).getByRole("button", { name: "Open folder" }));
    await user.click(within(workspace).getByRole("button", { name: "Open in VS Code" }));
    await user.click(within(card).getByRole("button", { name: "Add action" }));
    expect(onOpenFolder).toHaveBeenCalledOnce();
    expect(onOpenInEditor).toHaveBeenCalledExactlyOnceWith("vscode");
    expect(onAddAction).toHaveBeenCalledOnce();
    const lineage = within(card).getByRole("region", { name: "Lineage · 1 running" });
    await user.click(within(lineage).getByText("Agent 2"));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(agentId(2), "panel");
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveFocus();
  });

  it("closes the popover on an outside press but not on presses inside it", async () => {
    const user = userEvent.setup();
    render(<><WorkspaceHeader {...props()} /><button type="button">Elsewhere</button></>);
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    await user.click(await within(card).findByText("pcetomas"));
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
  });

  it("keeps the popover open per chat for the session and toggles with Mod+Shift+B", async () => {
    const user = userEvent.setup();
    const view = render(<WorkspaceHeader {...props()} />);
    fireEvent.keyDown(window, { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("dialog", { name: "Chat details" })).toHaveFocus();
    view.rerender(<WorkspaceHeader {...props({ conversation: otherChat })} />);
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    view.rerender(<WorkspaceHeader {...props()} />);
    expect(await screen.findByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    const xterm = document.createElement("div");
    xterm.className = "xterm";
    document.body.append(xterm);
    fireEvent.keyDown(xterm, { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true });
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    xterm.remove();
    await user.keyboard("{Control>}{Shift>}B{/Shift}{/Control}");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    expect(window.localStorage.getItem(CHAT_DETAILS_STORAGE_KEY)).toBeNull();
  });
});

describe("docked chat details card", () => {
  it("opens docked by default beside a wide chat, without taking focus, and positions against the chat column", async () => {
    mockLayout(1200);
    frame(props());
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    expect(card).toHaveAttribute("data-chat-details-placement", "docked");
    expect(card.parentElement).toHaveClass("workspace-frame");
    expect(document.querySelector(".workspace-header > [data-chat-details-docked]")).not.toBeNull();
    expect(card.style.top).toBe("61px");
    expect(card.style.right).toBe("412px");
    expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("776px");
    expect(card).not.toHaveFocus();
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "true");
    expect(await toggleButton()).not.toHaveAttribute("aria-expanded");
  });

  it("remembers a closed docked card per chat across remounts", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    const view = frame(props());
    await screen.findByRole("complementary", { name: "Chat details" });
    await user.click(await toggleButton());
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(CHAT_DETAILS_STORAGE_KEY)!)).toEqual([PARENT]);
    view.unmount();
    resetChatDetailsStateForTests();
    const next = frame(props());
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    next.rerender(
      <div className="workspace-frame">
        <WorkspaceHeader {...props({ conversation: otherChat })} />
        <div className="workspace-body"><div className="workspace-chat-column" /></div>
      </div>,
    );
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    await user.click(await toggleButton());
    await user.click(await toggleButton());
    expect(screen.getByRole("complementary", { name: "Chat details" })).toHaveFocus();
    expect(JSON.parse(window.localStorage.getItem(CHAT_DETAILS_STORAGE_KEY)!)).toEqual([PARENT]);
  });

  it("closes the card when opening an agent opens the side panel and narrows the chat", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    const openAgent = vi.fn<OpenDelegatedAgent>(() => {
      mockLayout(900);
      document.querySelector(".workspace-frame")!.classList.add("has-right-panel");
    });
    frame(props({ details: { conversations: [parentShell, child(1, { latestTurn: turn("running", minutesAgo(3)) })], openAgent } }));
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    await user.click(await within(card).findByText("Agent 1"));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(agentId(1), "panel");
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull());
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    act(() => {
      mockLayout(1200);
      document.querySelector(".workspace-frame")!.classList.remove("has-right-panel");
    });
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
  });

  it("leaves focus for the opened agent instead of returning it to the toggle when the side panel closes the card", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    const openAgent = vi.fn<OpenDelegatedAgent>(() => {
      mockLayout(900);
      document.querySelector(".workspace-frame")!.classList.add("has-right-panel");
    });
    frame(props({ details: { conversations: [parentShell, child(1, { latestTurn: turn("running", minutesAgo(3)) })], openAgent } }));
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    await user.click(await within(card).findByText("Agent 1"));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull());
    expect(await toggleButton()).not.toHaveFocus();
  });

  it("shows no card when a chat opens with its side panel already open, and docks it once the panel closes", async () => {
    mockLayout(900);
    const view = frame(props());
    document.querySelector(".workspace-frame")!.classList.add("has-right-panel");
    view.rerender(
      <div className="workspace-frame has-right-panel">
        <WorkspaceHeader {...props({ conversation: otherChat })} />
        <div className="workspace-body">
          <div className="workspace-chat-column" style={{ "--transcript-max-width": "720px" } as React.CSSProperties}>
            <main className="chat-workspace"><div className="message-scroll" style={{ paddingLeft: "88px" }} /></main>
          </div>
        </div>
      </div>,
    );
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    act(() => {
      mockLayout(1200);
      document.querySelector(".workspace-frame")!.classList.remove("has-right-panel");
    });
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the popover from the toggle, closes it when the side panel opens, and drops it when the card docks", async () => {
    const user = userEvent.setup();
    mockLayout(900);
    frame(props());
    const toggle = await toggleButton();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(screen.getByRole("dialog", { name: "Chat details" })).toHaveAttribute("data-chat-details-placement", "popover");
    act(() => { document.querySelector(".workspace-frame")!.classList.add("has-right-panel"); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull());
    act(() => { document.querySelector(".workspace-frame")!.classList.remove("has-right-panel"); });
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    await user.click(toggle);
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    act(() => {
      mockLayout(1200);
      window.dispatchEvent(new Event("resize"));
    });
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    act(() => {
      mockLayout(900);
      window.dispatchEvent(new Event("resize"));
    });
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull());
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("persists only a closed docked card, never an open popover", async () => {
    const user = userEvent.setup();
    mockLayout(900);
    const view = frame(props());
    await user.click(await toggleButton());
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    expect(window.localStorage.getItem(CHAT_DETAILS_STORAGE_KEY)).toBeNull();
    view.unmount();
    resetChatDetailsStateForTests();
    mockLayout(900);
    frame(props());
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    cleanup();
    mockLayout(1200);
    frame(props());
    await user.click(await toggleButton());
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(CHAT_DETAILS_STORAGE_KEY)!)).toEqual([PARENT]);
    cleanup();
    resetChatDetailsStateForTests();
    mockLayout(1200);
    frame(props());
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
  });
  it("switches to a popover that starts closed when the chat gets too narrow, and ignores Escape while docked", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    frame(props());
    await screen.findByRole("complementary", { name: "Chat details" });
    await user.keyboard("{Escape}");
    expect(screen.getByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    vi.restoreAllMocks();
    mockLayout(900);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    await user.click(await toggleButton());
    expect(screen.getByRole("dialog", { name: "Chat details" })).toHaveAttribute("data-chat-details-placement", "popover");
  });

  it("ends the popover above the composer so its queued actions stay reachable", async () => {
    const user = userEvent.setup();
    let composerTop = 600;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("composer-region")) return rect(280, composerTop, 900, 900 - composerTop);
      if (this.classList.contains("workspace-frame")) return rect(280, 0, 1600, 900);
      if (this.classList.contains("workspace-header")) return rect(280, 0, 1020, 48);
      if (this.classList.contains("workspace-chat-column") || this.classList.contains("chat-workspace")) return rect(280, 49, 900, 800);
      return rect(0, 0, 0, 0);
    });
    render(
      <div className="workspace-frame">
        <WorkspaceHeader {...props()} />
        <div className="workspace-body">
          <div className="workspace-chat-column" style={{ "--transcript-max-width": "720px" } as React.CSSProperties}>
            <main className="chat-workspace">
              <div className="message-scroll" style={{ paddingLeft: "88px" }} />
              <div className="composer-region" />
            </main>
          </div>
        </div>
      </div>,
    );
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    expect(card).toHaveAttribute("data-chat-details-placement", "popover");
    expect(card.style.top).toBe("56px");
    expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("536px");
    composerTop = 420;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("356px");
    composerTop = 60;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("0px");
  });

  it("ends the popover above the primary chat's composer in split view", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("composer-region")) return rect(0, 310, 720, 490);
      if (this.classList.contains("workspace-frame")) return rect(0, 0, 1440, 800);
      if (this.classList.contains("workspace-header")) return rect(0, 0, 1200, 48);
      if (this.classList.contains("conversation-pane-chat") || this.classList.contains("chat-workspace")) return rect(0, 48, 720, 390);
      return rect(0, 0, 0, 0);
    });
    render(
      <div className="workspace-frame">
        <WorkspaceHeader {...props()} />
        <div className="workspace-body">
          <main className="conversation-split-view">
            <section className="conversation-split-pane is-primary-position" id="primary-conversation-pane">
              <div className="conversation-split-content">
                <div className="conversation-pane-workspace" data-pane-owner="primary">
                  <div className="conversation-pane-chat">
                    <main className="chat-workspace">
                      <div className="message-scroll" />
                      <div className="composer-region" />
                    </main>
                  </div>
                </div>
              </div>
            </section>
          </main>
        </div>
      </div>,
    );
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("246px");
  });
});

function SplitFrame({ composer, panel }: { composer: boolean; panel: "none" | "hidden" | "open" }): React.JSX.Element {
  return (
    <div className="workspace-frame">
      <WorkspaceHeader {...props()} />
      <div className="workspace-body">
        <main className="conversation-split-view">
          <section className="conversation-split-pane is-primary-position" id="primary-conversation-pane">
            <div className="conversation-split-content">
              <div className={`conversation-pane-workspace${panel === "none" ? "" : " has-tools"}`} data-pane-owner="primary">
                <div className="conversation-pane-chat">
                  <main className="chat-workspace">
                    <div className="message-scroll" />
                    {composer && <div className="composer-region" />}
                  </main>
                </div>
                {panel !== "none" && <aside className="workspace-panel is-inline" aria-label="Workspace tools" hidden={panel === "hidden"} />}
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function mockSplitLayout(): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("composer-region")) return rect(0, 310, 720, 490);
    if (this.classList.contains("workspace-frame")) return rect(0, 0, 1440, 800);
    if (this.classList.contains("workspace-header")) return rect(0, 0, 1200, 48);
    if (this.classList.contains("conversation-pane-chat") || this.classList.contains("chat-workspace")) return rect(0, 48, 720, 390);
    return rect(0, 0, 0, 0);
  });
}

describe("split view chat details follow-ups", () => {
  it("closes the split popover when an agent opens the primary pane's stacked side panel, as it does outside split view", async () => {
    const user = userEvent.setup();
    mockSplitLayout();
    const view = render(<SplitFrame composer panel="none" />);
    await user.click(await toggleButton());
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    view.rerender(<SplitFrame composer panel="open" />);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull());
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
  });

  it("closes the split popover when a hidden stacked side panel is shown for an agent", async () => {
    const user = userEvent.setup();
    mockSplitLayout();
    const view = render(<SplitFrame composer panel="hidden" />);
    await user.click(await toggleButton());
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    view.rerender(<SplitFrame composer panel="open" />);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull());
  });

  it("caps the split popover above a composer that mounts after the popover opened", async () => {
    const user = userEvent.setup();
    mockSplitLayout();
    const view = render(<SplitFrame composer={false} panel="none" />);
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    expect(card.style.getPropertyValue("--chat-details-max-height")).not.toBe("246px");
    view.rerender(<SplitFrame composer panel="none" />);
    await waitFor(() => expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("246px"));
  });
});

function gitStatus(overrides: Partial<GitStatusSnapshot> = {}): GitStatusSnapshot {
  return {
    isRepository: true, root: "/home/me/pcetomas", branch: "feat/previous-agents", upstream: "origin/feat/previous-agents",
    ahead: 0, behind: 0, hasRemote: true,
    pullRequest: { available: true, remoteName: "origin", forge: "github", unavailableReason: null },
    files: [], insertions: 0, deletions: 0, ...overrides,
  };
}

describe("version control section", () => {
  it("shows the branch with its sync state and reuses the branch menu", async () => {
    const user = userEvent.setup();
    const onRefreshBranches = vi.fn();
    const view = render(<WorkspaceHeader {...props({ gitStatus: gitStatus({ ahead: 2, behind: 1 }), onRefreshBranches })} />);
    await user.click(await toggleButton());
    const section = await screen.findByRole("region", { name: "Version control" });
    const branch = within(section).getByRole("button", { name: "Branch feat/previous-agents" });
    expect(branch).toHaveTextContent("↑2 ↓1");
    expect(within(section).queryByRole("button", { name: "Pull request" })).toBeNull();
    await user.click(branch);
    expect(onRefreshBranches).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    view.rerender(<WorkspaceHeader {...props({ gitStatus: gitStatus(), onRefreshBranches })} />);
    await user.click(await toggleButton());
    const upToDate = await screen.findByRole("button", { name: "Branch feat/previous-agents" });
    expect(upToDate.querySelector(".chat-details-row-trailing")).toBeNull();
    expect(upToDate).toHaveAccessibleDescription("Up to date with last fetch · Switch or create a branch");
  });

  it("reads the Git status again each time More Git actions opens", async () => {
    const user = userEvent.setup();
    const onRefreshGitStatus = vi.fn();
    render(<WorkspaceHeader {...props({ gitStatus: gitStatus(), onRefreshGitStatus })} />);
    await user.click(await toggleButton());
    const section = await screen.findByRole("region", { name: "Version control" });
    const more = within(section).getByRole("button", { name: "More Git actions" });
    expect(onRefreshGitStatus).not.toHaveBeenCalled();
    await user.click(more);
    expect(onRefreshGitStatus).toHaveBeenCalledOnce();
    await user.click(more);
    expect(screen.queryByRole("menu", { name: "Git actions" })).toBeNull();
    expect(onRefreshGitStatus).toHaveBeenCalledOnce();
    await user.click(more);
    expect(onRefreshGitStatus).toHaveBeenCalledTimes(2);
  });

  it("puts the next Git step and the Git menu on the branch row", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const onPull = vi.fn();
    const onOpenPullRequest = vi.fn();
    const onFetch = vi.fn();
    const files: GitStatusSnapshot["files"] = [
      { path: "src/a.ts", status: "M", insertions: 1, deletions: 0, untracked: false, staged: false, unstaged: true, indexStatus: ".", worktreeStatus: "M" },
    ];
    const header = (status: GitStatusSnapshot, busy = false) =>
      <WorkspaceHeader {...props({ gitStatus: status, busy, onCommit, onPull, onOpenPullRequest, onFetch })} />;
    const view = render(header(gitStatus({ files, insertions: 1 })));
    await user.click(await toggleButton());
    const section = await screen.findByRole("region", { name: "Version control" });
    const row = section.querySelector(".chat-details-row-group")!;
    expect([...row.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Branch feat/previous-agents", "Commit", "More Git actions"]);
    await user.click(within(section).getByRole("button", { name: "Commit" }));
    expect(onCommit).toHaveBeenCalledOnce();

    view.rerender(header(gitStatus({ behind: 3 })));
    await user.click(within(section).getByRole("button", { name: "Pull" }));
    expect(onPull).toHaveBeenCalledOnce();

    view.rerender(header(gitStatus()));
    const idle = within(section).getByRole("button", { name: "Commit" });
    expect(idle).toHaveAttribute("aria-disabled", "true");
    expect(idle).toHaveAccessibleDescription("Branch is up to date. Nothing to commit or push.");
    await user.click(idle);
    expect(onCommit).toHaveBeenCalledOnce();

    const more = within(section).getByRole("button", { name: "More Git actions" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    const menu = await screen.findByRole("menu", { name: "Git actions" });
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(more).toHaveAttribute("aria-controls", menu.id);
    expect(menu.closest("[data-chat-details-layer]")).not.toBeNull();
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: "Commit" })).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Git actions" })).toBeNull();
    expect(more).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();

    await user.click(more);
    await waitFor(() => expect(within(screen.getByRole("menu", { name: "Git actions" })).getByRole("menuitem", { name: "Commit" })).toHaveFocus());
    await user.keyboard("{Tab}");
    expect(screen.queryByRole("menu", { name: "Git actions" })).toBeNull();
    expect(more).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();

    await user.click(more);
    await user.click(within(await screen.findByRole("menu", { name: "Git actions" })).getByRole("menuitem", { name: "Pull request" }));
    expect(onOpenPullRequest).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu", { name: "Git actions" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();

    await user.click(more);
    await user.click(within(await screen.findByRole("menu", { name: "Git actions" })).getByRole("menuitem", { name: "Fetch" }));
    expect(onFetch).toHaveBeenCalledOnce();

    view.rerender(header(gitStatus({ ahead: 2, behind: 1 })));
    await user.click(more);
    const diverged = within(await screen.findByRole("menu", { name: "Git actions" })).getByRole("menuitem", { name: "Pull request" });
    expect(diverged).toHaveAttribute("aria-disabled", "true");
    expect(diverged).toHaveAccessibleDescription("Reconcile this diverged branch before creating a pull request.");
    await user.click(diverged);
    expect(onOpenPullRequest).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Branch feat/previous-agents" }));
    expect(screen.queryByRole("menu", { name: "Git actions" })).toBeNull();
  });

  it("names a detached head, offers to create a branch and leaves non-repositories out", async () => {
    const user = userEvent.setup();
    const onRefreshBranches = vi.fn();
    const view = render(<WorkspaceHeader {...props({ onRefreshBranches, gitStatus: gitStatus({ branch: null, upstream: null,
      pullRequest: { available: false, remoteName: "origin", forge: null, unavailableReason: "unsupported-forge" } }) })} />);
    await user.click(await toggleButton());
    const section = await screen.findByRole("region", { name: "Version control" });
    const detached = within(section).getByRole("button", { name: "Branch Detached HEAD" });
    expect(detached.querySelector(".chat-details-row-label")).toHaveTextContent("Detached HEAD");
    expect(detached.querySelector(".chat-details-row-trailing")).toBeNull();
    await user.click(within(section).getByRole("button", { name: "Create branch" }));
    expect(onRefreshBranches).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    await user.click(await toggleButton());
    view.rerender(<WorkspaceHeader {...props({ gitStatus: gitStatus({ isRepository: false }) })} />);
    expect(screen.queryByRole("region", { name: "Version control" })).toBeNull();
    expect(screen.getByRole("region", { name: "Workspace" })).toBeInTheDocument();
  });
});

describe("changes and editor rows", () => {
  it("ends the version control section with a Changes row that opens the changes surface", async () => {
    const user = userEvent.setup();
    const onOpenChanges = vi.fn();
    const files: GitStatusSnapshot["files"] = [
      { path: "src/a.ts", status: "M", insertions: 10, deletions: 3, untracked: false, staged: false, unstaged: true, indexStatus: ".", worktreeStatus: "M" },
      { path: "src/b.ts", status: "A", insertions: 8, deletions: 0, untracked: false, staged: false, unstaged: true, indexStatus: ".", worktreeStatus: "A" },
    ];
    const view = render(<WorkspaceHeader {...props({ gitStatus: gitStatus({ files, insertions: 18, deletions: 3 }), onOpenChanges })} />);
    await user.click(await toggleButton());
    const section = await screen.findByRole("region", { name: "Version control" });
    const changes = within(section).getByRole("button", { name: "Changes, 2 files uncommitted, 18 added, 3 removed" });
    expect(section.lastElementChild).toBe(changes);
    expect(changes).toHaveAttribute("data-chat-details-changes", "Uncommitted");
    expect(changes.querySelector(".chat-details-row-label")).toHaveTextContent(/^Changes$/u);
    expect(changes.querySelector(".stat-additions")).toHaveTextContent("+18");
    expect(changes.querySelector(".stat-deletions")).toHaveTextContent("−3");
    await user.click(changes);
    expect(onOpenChanges).toHaveBeenCalledOnce();

    view.rerender(<WorkspaceHeader {...props({ gitStatus: gitStatus(), onOpenChanges })} />);
    const clean = within(section).getByRole("button", { name: "Changes, working tree clean, 0 added, 0 removed" });
    expect(clean).toHaveAttribute("data-chat-details-changes", "Clean");
    expect(clean.querySelector(".chat-details-row-label")).toHaveTextContent(/^Changes$/u);
    view.rerender(<WorkspaceHeader {...props({ gitStatus: gitStatus({ files, truncated: true }), onOpenChanges })} />);
    const partial = within(section).getByRole("button", { name: /^Changes, at least 2 files changed/u });
    expect(partial).toHaveAttribute("data-chat-details-changes", "Partial");
    expect(partial.querySelector(".chat-details-row-state")).toHaveTextContent("Partial");
    view.rerender(<WorkspaceHeader {...props({ gitStatus: gitStatus({ files }), onOpenChanges, filesAvailable: false })} />);
    expect(within(section).queryByRole("button", { name: /^Changes/u })).toBeNull();
    expect(within(section).getByRole("group", { name: /^Changes, 2 files uncommitted/u })).toBeInTheDocument();
  });

  it("keeps Open in on the workspace row as the preferred editor and a chevron menu of the detected editors", async () => {
    const user = userEvent.setup();
    const onOpenInEditor = vi.fn();
    render(<WorkspaceHeader {...props({
      preferredEditor: "vscode",
      detectedEditors: [{ id: "vscode", label: "VS Code" }, { id: "zed", label: "Zed" }],
      onOpenInEditor,
    })} />);
    await user.click(await toggleButton());
    const workspace = await screen.findByRole("region", { name: "Workspace" });
    expect(workspace.querySelectorAll(".chat-details-row")).toHaveLength(1);
    expect([...workspace.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Open folder", "Open in VS Code", "Choose editor"]);
    const row = within(workspace).getByRole("group", { name: "pcetomas" });
    expect(within(row).getAllByRole("button")).toHaveLength(3);
    for (const name of ["Open folder", "Open in VS Code", "Choose editor"]) {
      expect(screen.getAllByRole("button", { name }), name).toHaveLength(1);
    }
    const names = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(new Set(names).size).toBe(names.length);
    await user.click(within(workspace).getByRole("button", { name: "Open in VS Code" }));
    expect(onOpenInEditor).toHaveBeenLastCalledWith("vscode");
    const chevron = within(workspace).getByRole("button", { name: "Choose editor" });
    expect(chevron).toHaveAttribute("aria-expanded", "false");
    await user.click(chevron);
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu", { name: "Open in editor" });
    expect(chevron).toHaveAttribute("aria-controls", menu.id);
    expect(menu).toHaveAttribute("data-chat-details-layer");
    expect(within(menu).getByRole("menuitemradio", { name: "VS Code" })).toHaveFocus();
    expect(within(menu).getByRole("menuitemradio", { name: "VS Code" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("menuitemradio", { name: "Zed" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "Open in editor" })).toBeNull();
    expect(chevron).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    await user.click(chevron);
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(screen.queryByRole("menu", { name: "Open in editor" })).toBeNull();
    expect(chevron).toHaveFocus();
    await user.click(chevron);
    await user.click(within(screen.getByRole("menu", { name: "Open in editor" })).getByRole("menuitemradio", { name: "Zed" }));
    expect(onOpenInEditor).toHaveBeenLastCalledWith("zed");
    expect(screen.queryByRole("menu", { name: "Open in editor" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
  });

  it("keeps a single editor as one control without a chevron", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({ preferredEditor: "vscode", onOpenInEditor: vi.fn() })} />);
    await user.click(await toggleButton());
    const workspace = await screen.findByRole("region", { name: "Workspace" });
    expect(within(workspace).getByRole("button", { name: "Open in VS Code" })).toBeInTheDocument();
    expect(within(workspace).queryByRole("button", { name: "Choose editor" })).toBeNull();
  });
});

const METER_NOW = Date.parse("2026-09-09T12:00:00.000Z");

function usageSummary(overrides: {
  limits?: EnvironmentUsageSummary["quota"]["limits"];
  modelNames?: readonly string[];
  quota?: Partial<EnvironmentUsageSummary["quota"]>;
  context?: Partial<EnvironmentUsageSummary["context"]>;
} = {}): EnvironmentUsageSummary {
  return {
    providerId: "codex",
    providerLabel: "Codex",
    modelNames: overrides.modelNames ?? ["gpt-5.2-codex"],
    context: {
      quality: "current", remainingPercent: 84, valueLabel: "84%", accessibleLabel: "Context 84% remaining",
      updatedAt: "2026-09-09T11:59:00.000Z", ...overrides.context,
    },
    quota: {
      freshness: "current", source: "selected-route", updatedAt: "2026-09-09T11:59:00.000Z",
      limits: overrides.limits ?? [
        { id: "codex:primary", label: "Primary", remainingPercent: 62, windowMinutes: 300, resetsAt: "2026-09-09T14:05:00.000Z" },
        { id: "codex:secondary", label: "Primary · secondary", remainingPercent: 39, windowMinutes: 10_080, resetsAt: "2026-09-12T12:00:00.000Z" },
      ],
      ...overrides.quota,
    },
  };
}

describe("ambient usage meters", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(METER_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends the card with the session limit, the weekly limit and the context left, each opening Usage", async () => {
    const user = userEvent.setup();
    const onOpenUsage = vi.fn();
    render(<WorkspaceHeader {...props({ gitStatus: gitStatus(), usage: usageSummary(), onOpenUsage })} />);
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    const meters = await within(card).findByRole("region", { name: "Usage · Codex" });
    expect(meters.previousElementSibling?.querySelector('[aria-label="Version control"]')).not.toBeNull();
    const rows = within(meters).getAllByRole("button");
    expect(rows.map((row) => row.getAttribute("aria-label")))
      .toEqual(["Session: 62% left", "Weekly: 39% left", "Context: 84% left"]);
    expect(rows.map((row) => row.querySelector(".chat-details-meter-value")!.textContent))
      .toEqual(["62% left", "39% left", "84% left"]);
    expect(rows[0]).toHaveAccessibleDescription("Resets in 2h 5m");
    expect(rows[1]).toHaveAccessibleDescription("Resets in 3d 0h");
    expect(rows[0]!.querySelector(".lucide-clock")).not.toBeNull();
    expect(rows[1]!.querySelector(".lucide-calendar-days")).not.toBeNull();
    expect(rows[2]!.querySelector<HTMLElement>(".chat-details-meter-bar > i")!.style.getPropertyValue("--meter-value")).toBe("84%");
    expect(meters.querySelector("[data-low], [data-reset-due], [data-stale], [data-arrived]")).toBeNull();
    for (const row of rows) await user.click(row);
    expect(onOpenUsage).toHaveBeenCalledTimes(3);
  });

  it.each([
    [68_000, "66%"],
    [185_000, "8%"],
  ])("reads the context the way the composer's ring and the limits do with %i of 200000 tokens in use", async (usedTokens, left) => {
    const user = userEvent.setup();
    const snapshot: ThreadUsageSnapshot = {
      conversationId: PARENT, turnId: null, usedTokens, totalProcessedTokens: null, totalProcessedScope: null,
      maxTokens: 200_000, inputTokens: null, cachedInputTokens: null, cacheWriteInputTokens: null, outputTokens: null,
      reasoningOutputTokens: null, compactsAutomatically: null, updatedAt: "2026-09-09T11:59:00.000Z",
    };
    render(<>
      <UsageIndicator usage={snapshot} rateLimits={[]} quotaSource="selected-route" mode="expanded" providerLabel="Codex" onModeChange={vi.fn()}
        rateLimitState={{ freshness: "fresh", provenance: "provider", updatedAt: null, lastAttemptedAt: null, refreshing: false }} />
      <WorkspaceHeader {...props({ onOpenUsage: vi.fn(), usage: usageSummary({ context: contextUsageDisplayValue(snapshot, "current") }) })} />
    </>);
    expect(screen.getByRole("button", { name: /^Open usage and context/u })).toHaveAccessibleName(new RegExp(`Context window ${left} remaining`, "u"));
    expect(document.querySelector(".usage-popover-trigger .usage-context-ring-label")).toHaveTextContent(new RegExp(`^${left.slice(0, -1)}$`, "u"));
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    const context = within(meters).getByRole("button", { name: `Context: ${left} left` });
    expect(context.querySelector(".chat-details-meter-value")).toHaveTextContent(`${left} left`);
    expect(context.querySelector<HTMLElement>(".chat-details-meter-bar > i")!.style.getPropertyValue("--meter-value")).toBe(left);
    for (const row of meters.querySelectorAll(".chat-details-meter-value")) expect(row).toHaveTextContent(/^\d+% left$/u);
  });

  it("shows only what the chat's provider reports and no section when it reports nothing", async () => {
    const user = userEvent.setup();
    const onOpenUsage = vi.fn();
    const header = (usage: EnvironmentUsageSummary | null) => <WorkspaceHeader {...props({ usage, onOpenUsage })} />;
    const view = render(header(null));
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    await within(card).findByRole("region", { name: "Workspace" });
    const labels = () => [...card.querySelectorAll("[data-chat-details-meter]")].map((row) => row.getAttribute("aria-label"));
    expect(card.querySelector(".chat-details-meters")).toBeNull();

    view.rerender(header(usageSummary({ quota: { source: "api-key", freshness: "unavailable" } })));
    expect(labels()).toEqual(["Context: 84% left"]);

    view.rerender(header(usageSummary({ context: { quality: "unavailable", remainingPercent: null } })));
    expect(labels()).toEqual(["Session: 62% left", "Weekly: 39% left"]);

    view.rerender(header(usageSummary({ limits: [], context: { quality: "unavailable", remainingPercent: null } })));
    expect(card.querySelector(".chat-details-meters")).toBeNull();

    view.rerender(header(usageSummary({
      limits: [{ id: "claude:five-hour", label: "5-hour limit", remainingPercent: 71, windowMinutes: 300, resetsAt: null }],
      context: { quality: "unavailable", remainingPercent: null },
    })));
    expect(labels()).toEqual(["5-hour limit: 71% left"]);
    expect(card.querySelector("[data-chat-details-meter]")).toHaveAccessibleDescription("Reset time unavailable");
  });

  it("marks a low limit, a reset that is due, stale readings and a nearly full context", () => {
    const model = chatDetailsMetersModel(usageSummary({
      limits: [
        { id: "codex:primary", label: "Primary", remainingPercent: 12, windowMinutes: 300, resetsAt: "2026-09-09T14:05:00.000Z" },
        { id: "codex:secondary", label: "Primary · secondary", remainingPercent: 4, windowMinutes: 10_080, resetsAt: "2026-09-09T11:00:00.000Z" },
      ],
      quota: { freshness: "stale" },
      context: { quality: "stale", remainingPercent: 9 },
    }), METER_NOW)!;
    expect(model.limits.map(({ low, resetDue, accessibleLabel, hint, span }) => ({ low, resetDue, accessibleLabel, hint, span }))).toEqual([
      { low: true, resetDue: false, accessibleLabel: "Session: 12% left", hint: "May be out of date · Resets in 2h 5m", span: "hours" },
      { low: false, resetDue: true, accessibleLabel: "Weekly: reset due, updating", hint: "May be out of date · Reset due · updating", span: "days" },
    ]);
    expect(model.context).toEqual({ remainingPercent: 9, stale: true, low: true, accessibleLabel: "Context: 9% left, from the previous turn" });
    expect(chatDetailsMetersModel(null, METER_NOW)).toBeNull();
    expect(chatDetailsMetersModel(usageSummary({ quota: { source: "isolated" }, context: { quality: "unavailable", remainingPercent: null } }), METER_NOW)).toBeNull();
  });

  it("renders the low, reset and stale states", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({
      onOpenUsage: vi.fn(),
      usage: usageSummary({
        limits: [
          { id: "codex:secondary", label: "Codex usage · secondary", remainingPercent: 4, windowMinutes: 10_080, resetsAt: "2026-09-09T11:00:00.000Z" },
          { id: "codex:primary", label: "Codex usage", remainingPercent: 12, windowMinutes: 300, resetsAt: "2026-09-09T14:05:00.000Z" },
        ],
        context: { quality: "stale", remainingPercent: 9 },
      }),
    })} />);
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    const [session, weekly, context] = within(meters).getAllByRole("button");
    expect(within(meters).getAllByRole("button")).toHaveLength(3);
    expect(session).toHaveAccessibleName("Session: 12% left");
    expect(session).toHaveAttribute("data-low", "true");
    expect(weekly).toHaveAccessibleName("Weekly: reset due, updating");
    expect(weekly).toHaveAttribute("data-reset-due", "true");
    expect(weekly).not.toHaveAttribute("data-low");
    expect(weekly!.querySelector(".chat-details-meter-value")).toHaveTextContent(/^Reset$/u);
    expect(context).toHaveAttribute("data-stale", "true");
    expect(context).toHaveAttribute("data-low", "true");
    expect(context).toHaveAccessibleDescription("From the previous turn");
  });

  it("keeps a nearly exhausted Weekly limit in view on an account with several weekly windows", async () => {
    const user = userEvent.setup();
    const week = { windowMinutes: 10_080, resetsAt: "2026-09-12T12:00:00.000Z" };
    const claude = (modelNames: readonly string[], apps = 95) => usageSummary({
      modelNames,
      limits: [
        { id: "claude:five_hour", label: "Session", remainingPercent: 80, windowMinutes: 300, resetsAt: "2026-09-09T14:05:00.000Z" },
        { id: "claude:seven_day", label: "Weekly", remainingPercent: 5, ...week },
        { id: "claude:seven_day_oauth_apps", label: "Weekly · Apps", remainingPercent: apps, ...week },
        { id: "claude:seven_day_opus", label: "Weekly · Opus", remainingPercent: 60, ...week },
        { id: "claude:seven_day_sonnet", label: "Weekly · Sonnet", remainingPercent: 90, ...week },
      ],
      context: { quality: "unavailable", remainingPercent: null },
    });
    const header = (usage: EnvironmentUsageSummary) => <WorkspaceHeader {...props({ usage, onOpenUsage: vi.fn() })} />;
    const view = render(header(claude(["claude-haiku-4-5"])));
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    const rows = () => within(meters).getAllByRole("button");
    expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["Session: 80% left", "Weekly: 5% left"]);
    expect(rows()[1]).toHaveAttribute("data-low", "true");
    expect(rows()[0]).not.toHaveAttribute("data-low");

    view.rerender(header(claude(["claude-sonnet-4-5", "sonnet"])));
    expect(rows().map((row) => row.getAttribute("aria-label")))
      .toEqual(["Session: 80% left", "Weekly: 5% left", "Weekly · Sonnet: 90% left"]);
    expect(rows()[2]!.querySelector(".lucide-calendar-days")).not.toBeNull();

    view.rerender(header(claude(["claude-opus-4-5"], 2)));
    expect(rows().map((row) => row.getAttribute("aria-label")))
      .toEqual(["Session: 80% left", "Weekly: 5% left", "Weekly · Apps: 2% left", "Weekly · Opus: 60% left"]);
    expect(rows()[2]).toHaveAttribute("data-low", "true");
  });

  it("animates only meters that arrive after the card opened, and never under reduced motion", async () => {
    const user = userEvent.setup();
    const header = (usage: EnvironmentUsageSummary | null) => <WorkspaceHeader {...props({ usage, onOpenUsage: vi.fn() })} />;
    const view = render(header(usageSummary({ limits: [], quota: { source: "isolated" } })));
    await user.click(await toggleButton());
    const card = screen.getByRole("dialog", { name: "Chat details" });
    await waitFor(() => expect(card.querySelectorAll("[data-chat-details-meter]")).toHaveLength(1));
    expect(card.querySelector("[data-arrived]")).toBeNull();
    view.rerender(header(usageSummary()));
    const arrived = [...card.querySelectorAll("[data-chat-details-meter]")].map((row) => row.hasAttribute("data-arrived"));
    expect(arrived).toEqual([true, true, false]);
    const css = rendererCss("components/workspace-header/details/ChatDetailsCard.css");
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*:is\(\.chat-details-meter, \.chat-details-row-group\)\[data-arrived\] \{\s*animation: chat-details-meter-arrive var\(--dur\) var\(--ease-out-soft\) both;/u);
  });

  it("offers no compact action where the chat cannot be compacted", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({ usage: usageSummary(), onOpenUsage: vi.fn(), contextCompaction: null })} />);
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    expect(within(meters).getByRole("button", { name: "Context: 84% left" })).toBeInTheDocument();
    expect(within(meters).queryByRole("button", { name: /compact/iu })).toBeNull();
  });

  it("ends the compaction under StrictMode's double mount", async () => {
    const user = userEvent.setup();
    const run = vi.fn().mockResolvedValue({ message: "Context compacted." });
    render(
      <StrictMode>
        <WorkspaceHeader {...props({ usage: usageSummary(), onOpenUsage: vi.fn(), contextCompaction: { state: "ready", reason: null, run } })} />
      </StrictMode>,
    );
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    await user.click(within(meters).getByRole("button", { name: "Compact context" }));
    expect(await within(meters).findByRole("status")).toHaveTextContent("Context compacted.");
    expect(within(meters).getByRole("button", { name: "Compact context" })).not.toHaveAttribute("aria-busy");
  });

  it("compacts from the end of the Context row, shows progress, then reports the result", async () => {
    const user = userEvent.setup();
    const onOpenUsage = vi.fn();
    let finish: (result: { message: string }) => void = () => undefined;
    const run = vi.fn(() => new Promise<{ message: string }>((resolve) => { finish = resolve; }));
    render(<WorkspaceHeader {...props({ usage: usageSummary(), onOpenUsage, contextCompaction: { state: "ready", reason: null, run } })} />);
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    const compact = within(meters).getByRole("button", { name: "Compact context" });
    expect(compact.previousElementSibling).toBe(within(meters).getByRole("button", { name: "Context: 84% left" }));
    expect(compact.querySelector(".lucide-minimize2, .lucide-minimize-2")).not.toBeNull();
    expect(compact).not.toHaveAttribute("aria-disabled");
    await user.click(compact);
    expect(run).toHaveBeenCalledTimes(1);
    expect(onOpenUsage).not.toHaveBeenCalled();
    const working = within(meters).getByRole("button", { name: "Compacting context" });
    expect(working).toBe(compact);
    expect(working).toHaveAttribute("aria-disabled", "true");
    expect(working).toHaveAttribute("aria-busy", "true");
    expect(working.querySelector(".loading-mark")).not.toBeNull();
    await user.click(working);
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ message: "Context compacted." }); });
    expect(within(meters).getByRole("status")).toHaveTextContent("Context compacted.");
    expect(within(meters).getByRole("button", { name: "Compact context" })).not.toHaveAttribute("aria-disabled");
  });

  it("reports a failed compaction beside the meter and lets the user try again", async () => {
    const user = userEvent.setup();
    const run = vi.fn()
      .mockRejectedValueOnce(new Error("The provider could not compact this chat."))
      .mockResolvedValueOnce({ message: "Context compacted." });
    render(<WorkspaceHeader {...props({ usage: usageSummary(), onOpenUsage: vi.fn(), contextCompaction: { state: "ready", reason: null, run } })} />);
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    await user.click(within(meters).getByRole("button", { name: "Compact context" }));
    expect(await within(meters).findByRole("alert")).toHaveTextContent("The provider could not compact this chat.");
    await user.click(within(meters).getByRole("button", { name: "Compact context" }));
    expect(await within(meters).findByRole("status")).toHaveTextContent("Context compacted.");
    expect(within(meters).queryByRole("alert")).toBeNull();
  });

  it("keeps the compact action in place but unavailable while a turn runs or a compaction started elsewhere is in progress", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const header = (contextCompaction: HeaderProps["contextCompaction"]) =>
      <WorkspaceHeader {...props({ usage: usageSummary(), onOpenUsage: vi.fn(), contextCompaction })} />;
    const view = render(header({ state: "blocked", reason: "Wait for the current provider turn to finish.", run }));
    await user.click(await toggleButton());
    const meters = await screen.findByRole("region", { name: "Usage · Codex" });
    const blocked = within(meters).getByRole("button", { name: "Compact context" });
    expect(blocked).toHaveAttribute("aria-disabled", "true");
    expect(blocked).toHaveAccessibleDescription("Wait for the current provider turn to finish.");
    await user.click(blocked);
    view.rerender(header({ state: "compacting", reason: null, run }));
    const working = within(meters).getByRole("button", { name: "Compacting context" });
    expect(working).toHaveAttribute("aria-busy", "true");
    await user.click(working);
    expect(run).not.toHaveBeenCalled();
    view.rerender(header({ state: "ready", reason: null, run }));
    expect(within(meters).getByRole("button", { name: "Compact context" })).not.toHaveAttribute("aria-disabled");
  });

  it("uses the compact control height for rows, the full one for meters, and system colours in forced colours", () => {
    const css = rendererCss("components/workspace-header/details/ChatDetailsCard.css");
    expect(css).toMatch(/\.chat-details-row \{[^}]*height: var\(--control-height-small\);/u);
    expect(css).toMatch(/\.chat-details-row\.chat-details-meter \{\s*height: var\(--ui-control-height\);/u);
    expect(css).toMatch(/\.chat-details-row-action \{[^}]*width: var\(--control-height-small\);[^}]*height: var\(--control-height-small\);/u);
    expect(css).not.toContain("chat-details-split");
    const forced = css.slice(css.indexOf("@media (forced-colors: active) {\n  .chat-details-row-stat"));
    expect(forced).toContain(".chat-details-meter-bar {\n    border: 1px solid CanvasText;");
    expect(forced).toContain("background: Highlight;");
  });
});

describe("chat details review fixes", () => {
  it("returns focus to the toggle when Mod+Shift+B or a narrowing resize closes the card with focus inside", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props()} />);
    const toggle = await toggleButton();
    await user.keyboard("{Control>}{Shift>}B{/Shift}{/Control}");
    expect(await screen.findByRole("dialog", { name: "Chat details" })).toHaveFocus();
    await user.keyboard("{Control>}{Shift>}B{/Shift}{/Control}");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    expect(toggle).toHaveFocus();
    cleanup();

    mockLayout(1200);
    frame(props());
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    within(card).getByRole("button", { name: "Open folder" }).focus();
    fireEvent.keyDown(window, { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(await toggleButton()).toHaveFocus();
    fireEvent.keyDown(window, { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true });
    within(await screen.findByRole("complementary", { name: "Chat details" })).getByRole("button", { name: "Open folder" }).focus();
    act(() => {
      mockLayout(900);
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(await toggleButton()).toHaveFocus();
  });

  it("leaves focus where the user moved it when the card closes afterwards", async () => {
    mockLayout(1200);
    render(<>
      <div className="workspace-frame">
        <WorkspaceHeader {...props()} />
        <div className="workspace-body"><div className="workspace-chat-column"><main className="chat-workspace" /></div></div>
      </div>
      <button type="button">Composer</button>
    </>);
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    within(card).getByRole("button", { name: "Open folder" }).focus();
    screen.getByRole("button", { name: "Composer" }).focus();
    fireEvent.keyDown(window, { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(screen.getByRole("button", { name: "Composer" })).toHaveFocus();
  });

  it("renders the card in the workspace frame, outside the header stacking context, with a docked marker in the header", async () => {
    const user = userEvent.setup();
    mockLayout(900);
    frame(props());
    await user.click(await toggleButton());
    const popover = screen.getByRole("dialog", { name: "Chat details" });
    expect(popover.parentElement).toHaveClass("workspace-frame");
    expect(popover.closest(".workspace-header")).toBeNull();
    expect(popover.style.top).toBe("56px");
    expect(document.querySelector("[data-chat-details-docked]")).toBeNull();
    const css = rendererCss("components/workspace-header/details/ChatDetailsCard.css");
    const zIndex = Number(/\.chat-details-card \{[^}]*z-index: (?<z>\d+);/u.exec(css)?.groups?.z);
    const styles = rendererCss("styles.css");
    const sheet = Number(/\.workspace-body > \.workspace-panel\.is-sheet \{\s*position: absolute;\s*z-index: (?<z>\d+);/u.exec(styles)?.groups?.z);
    const corner = Number(/\.workspace-corner-controls \{[^}]*z-index: (?<z>\d+);/u.exec(styles)?.groups?.z);
    expect(sheet).toBeGreaterThan(0);
    expect(zIndex).toBeGreaterThan(sheet);
    expect(zIndex).toBeLessThan(corner);
    expect(css).toContain(".workspace-header:has(> [data-chat-details-docked]) ~ .workspace-body");
  });

  it("measures the chat above the terminal dock for the docked floor and height", async () => {
    mockLayout(1200, 440, 1600, 180);
    const view = frame(props());
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    view.unmount();
    mockLayout(1200, 800, 1600, 600);
    frame(props());
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    expect(card.style.getPropertyValue("--chat-details-max-height")).toBe("576px");
  });

  it("re-measures the transcript padding when the chat mounts inside an existing column", async () => {
    mockLayout(1000);
    render(
      <div className="workspace-frame">
        <WorkspaceHeader {...props()} />
        <div className="workspace-body"><div className="workspace-chat-column" style={{ "--transcript-max-width": "720px" } as React.CSSProperties}>
          <div className="conversation-detail-state" />
        </div></div>
      </div>,
    );
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    const column = document.querySelector(".workspace-chat-column")!;
    await act(async () => {
      column.innerHTML = '<main class="chat-workspace"><div class="message-scroll" style="padding-left: 88px"></div></main>';
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull());
  });

  it("picks up a docked card closed in another window", async () => {
    mockLayout(1200);
    frame(props());
    await screen.findByRole("complementary", { name: "Chat details" });
    act(() => {
      window.localStorage.setItem(CHAT_DETAILS_STORAGE_KEY, JSON.stringify([PARENT]));
      window.dispatchEvent(new StorageEvent("storage", { key: CHAT_DETAILS_STORAGE_KEY }));
    });
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    act(() => {
      window.localStorage.removeItem(CHAT_DETAILS_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: CHAT_DETAILS_STORAGE_KEY }));
    });
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
  });

  it("names a root checkout by its path", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({ checkoutPath: "/" })} />);
    await user.click(await toggleButton());
    expect(await within(screen.getByRole("dialog")).findByText("/")).toBeInTheDocument();
  });

  it("fades the card's scroll edges only while there is more to scroll", () => {
    const css = rendererCss("components/workspace-header/details/ChatDetailsCard.css");
    expect(css).toMatch(/@property --chat-details-fade-top \{[^}]*initial-value: 0px;/u);
    expect(css).toMatch(/@property --chat-details-fade-bottom \{[^}]*initial-value: 0px;/u);
    expect(css).toContain("animation-timeline: scroll(self), scroll(self);");
    expect(css).toContain("animation-range: 0 16px, calc(100% - 16px) 100%;");
    expect(css).toMatch(/@keyframes chat-details-fade-bottom \{\s*from \{\s*--chat-details-fade-bottom: 16px;/u);
  });
});

describe("milestone 2 review fixes for the card", () => {
  it("lifts the header above the card while one of its menus is open, and keeps both under the corner controls", () => {
    const css = rendererCss("components/workspace-header/details/ChatDetailsCard.css");
    const styles = rendererCss("styles.css");
    const raised = Number(/\.workspace-header:has\(\.header-popover:not\(\[hidden\]\)\) \{\s*z-index: (?<z>\d+);/u.exec(css)?.groups?.z);
    const card = Number(/\.chat-details-card \{[^}]*z-index: (?<z>\d+);/u.exec(css)?.groups?.z);
    const corner = Number(/\.workspace-corner-controls \{[^}]*z-index: (?<z>\d+);/u.exec(styles)?.groups?.z);
    expect(raised).toBeGreaterThan(card);
    expect(raised).toBeLessThan(corner);
  });

  it("brings the docked card back when the right panel closes with only the popover open", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    frame(props());
    await user.click(await toggleButton());
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    act(() => {
      mockLayout(900);
      document.querySelector(".workspace-frame")!.classList.add("has-right-panel");
    });
    await user.click(await toggleButton());
    expect(await screen.findByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    act(() => {
      mockLayout(1200);
      document.querySelector(".workspace-frame")!.classList.remove("has-right-panel");
    });
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    expect(window.localStorage.getItem(CHAT_DETAILS_STORAGE_KEY)).toBeNull();
  });

  it("shows no card when it would have no section", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({ checkoutPath: " ", project: { ...props().project!, name: " " }, gitStatus: null, details: null })} />);
    await user.click(await toggleButton());
    expect(await toggleButton()).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
  });
});

describe("re-check fixes for the card", () => {
  it("brings the docked card back when the corner button closes the right panel under an open popover", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    render(
      <div className="workspace-frame">
        <WorkspaceHeader {...props()} />
        <button type="button" data-right-panel-toggle onClick={() => {
          mockLayout(1200);
          document.querySelector(".workspace-frame")!.classList.remove("has-right-panel");
        }}>Toggle right panel</button>
        <div className="workspace-body"><div className="workspace-chat-column"><main className="chat-workspace" /></div></div>
      </div>,
    );
    await user.click(await toggleButton());
    act(() => {
      mockLayout(900);
      document.querySelector(".workspace-frame")!.classList.add("has-right-panel");
    });
    await user.click(await toggleButton());
    expect(await screen.findByRole("dialog", { name: "Chat details" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
  });

  it("does not restore the docked card when a later, separate press closes the panel", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    render(
      <div className="workspace-frame">
        <WorkspaceHeader {...props()} />
        <button type="button">Elsewhere</button>
        <div className="workspace-body"><div className="workspace-chat-column"><main className="chat-workspace" /></div></div>
      </div>,
    );
    await user.click(await toggleButton());
    act(() => {
      mockLayout(900);
      document.querySelector(".workspace-frame")!.classList.add("has-right-panel");
    });
    await user.click(await toggleButton());
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    act(() => {
      mockLayout(1200);
      document.querySelector(".workspace-frame")!.classList.remove("has-right-panel");
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull());
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
  });

  it("shows a refused agent open in the card", async () => {
    const user = userEvent.setup();
    const openAgent = vi.fn(() => false);
    render(<WorkspaceHeader {...props({ details: { conversations: [parentShell, child(1, { latestTurn: turn("running", minutesAgo(3)) })], openAgent } })} />);
    await user.click(await toggleButton());
    await user.click(await within(screen.getByRole("dialog")).findByText("Agent 1"));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(agentId(1), "panel");
    expect(screen.getByRole("alert")).toHaveTextContent("That agent's chat could not be opened.");
  });

  it("closes an open header menu when the window loses focus", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({ gitStatus: gitStatus() })} />);
    await user.click(await screen.findByRole("button", { name: "Choose where to open" }));
    expect(document.querySelector(".workspace-header .header-popover:not([hidden])")).not.toBeNull();
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(document.querySelector(".workspace-header .header-popover:not([hidden])")).toBeNull();
  });
});

describe("chat switch layout", () => {
  it("keeps the docked marker in the same commit that swaps the chat, so the transcript never measures an unshifted lane", async () => {
    mockLayout(1200);
    const seen: { chat: string; docked: boolean }[] = [];
    function Probe({ chat }: { chat: string }) {
      useLayoutEffect(() => {
        seen.push({ chat, docked: document.querySelector(".workspace-header > [data-chat-details-docked]") !== null });
      });
      return <main className="chat-workspace" />;
    }
    const tree = (chatValue: typeof chat) => (
      <div className="workspace-frame">
        <WorkspaceHeader {...props({ conversation: chatValue })} />
        <div className="workspace-body"><div className="workspace-chat-column"><Probe chat={chatValue.id} /></div></div>
      </div>
    );
    const view = render(tree(chat));
    await screen.findByRole("complementary", { name: "Chat details" });
    seen.length = 0;
    view.rerender(tree(otherChat));
    expect(seen[0]).toEqual({ chat: otherChat.id, docked: true });
    await screen.findByRole("complementary", { name: "Chat details" });
    seen.length = 0;
    view.rerender(tree(chat));
    expect(seen[0]).toEqual({ chat: chat.id, docked: true });
  });
});

describe("archived delegated children", () => {
  function archived(index: number, overrides: Partial<ArchivedDelegatedChild> = {}): ArchivedDelegatedChild {
    return {
      id: agentId(index), projectId: chat.projectId, title: `Agent ${index}`, providerId: "codex", modelLabel: "gpt-test",
      createdAt: minutesAgo(1000 - index), archivedAt: minutesAgo(1), delegatedFrom: { parentConversationId: PARENT },
      latestTurn: { status: "completed", startedAt: minutesAgo(30), completedAt: minutesAgo(17) }, ...overrides,
    };
  }

  it("keeps an archived child under Previous agents, ordered and counted, through archive and restore with the card open", async () => {
    const user = userEvent.setup();
    const openAgent = vi.fn<OpenDelegatedAgent>();
    const header = (conversations: ReturnType<typeof child>[], archivedChildren: ArchivedDelegatedChild[]) =>
      <WorkspaceHeader {...props({ details: { conversations: [parentShell, ...conversations], openAgent, archivedChildren } })} />;
    const view = render(header([child(1), child(2), child(3)], []));
    await user.click(await toggleButton());
    const previous = await screen.findByRole("button", { name: /Previous agents/u });
    expect(previous).toHaveTextContent("3");
    await user.click(previous);
    const titles = () => within(screen.getByRole("list", { name: "Previous agents" })).getAllByRole("button")
      .map((button) => button.querySelector(".delegated-agent-title")!.textContent);
    expect(titles()).toEqual(["Agent 3", "Agent 2", "Agent 1"]);

    view.rerender(header([child(1), child(3)], [archived(2)]));
    expect(titles()).toEqual(["Agent 3", "Agent 2", "Agent 1"]);
    const archivedRow = screen.getByText("Agent 2").closest("button")!;
    expect(archivedRow).toHaveAttribute("data-agent-status", "completed");
    expect(archivedRow.querySelector(".delegated-agent-trailing")).toHaveTextContent("13m");
    expect(screen.queryByRole("button", { name: "Stop Agent 2" })).toBeNull();
    await user.click(archivedRow);
    expect(openAgent).toHaveBeenLastCalledWith(agentId(2), "panel");

    view.rerender(header([child(1), child(2), child(3)], [archived(2)]));
    expect(titles()).toEqual(["Agent 3", "Agent 2", "Agent 1"]);
    view.rerender(header([child(1), child(2), child(3)], []));
    expect(titles()).toEqual(["Agent 3", "Agent 2", "Agent 1"]);
  });

  it("opens an archived child only in the side panel and explains why the main view is unavailable", async () => {
    const user = userEvent.setup();
    const openAgent = vi.fn<OpenDelegatedAgent>();
    const reason = "Open this chat in the main window to open its agents in the side panel.";
    const view = render(<WorkspaceHeader {...props({ details: { conversations: [parentShell], openAgent, archivedChildren: [archived(2)] } })} />);
    await user.click(await toggleButton());
    await user.click(await screen.findByRole("button", { name: /Previous agents/u }));
    const row = () => screen.getByText("Agent 2").closest("button")!;
    fireEvent.click(row(), { ctrlKey: true });
    fireEvent(row(), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(openAgent.mock.calls).toEqual([[agentId(2), "panel"], [agentId(2), "panel"]]);
    fireEvent.contextMenu(row());
    const main = within(screen.getByRole("menu")).getByRole("menuitem", { name: /Open in main view/u });
    expect(main).toHaveAttribute("aria-disabled", "true");
    expect(main).toHaveAccessibleDescription("Archived chats open read-only in the side panel.");
    fireEvent.click(main);
    expect(openAgent).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    view.rerender(<WorkspaceHeader {...props({ details: { conversations: [parentShell], openAgent, archivedChildren: [archived(2)], panelUnavailableReason: reason } })} />);
    expect(row()).toHaveAttribute("aria-disabled", "true");
    expect(row()).toHaveAccessibleDescription(reason);
    fireEvent.click(row(), { ctrlKey: true });
    expect(openAgent).toHaveBeenCalledTimes(2);
  });

  it("never lists an archived child as active and ignores other parents' archived children", async () => {
    const user = userEvent.setup();
    render(<WorkspaceHeader {...props({ details: { conversations: [parentShell], openAgent: vi.fn(),
      archivedChildren: [
        archived(4, { latestTurn: { status: "running", startedAt: minutesAgo(5), completedAt: null } }),
        archived(5, { latestTurn: null }),
        archived(6, { delegatedFrom: { parentConversationId: "50000000-0000-4000-8000-000000000000" } }),
      ] } })} />);
    await user.click(await toggleButton());
    const card = await screen.findByRole("dialog", { name: "Chat details" });
    expect(within(card).queryByRole("list", { name: "Active agents" })).toBeNull();
    const previous = await within(card).findByRole("button", { name: /Previous agents/u });
    expect(previous).toHaveTextContent("2");
    await user.click(previous);
    expect(screen.getByText("Agent 4").closest("button")).toHaveAttribute("data-agent-status", "stopped");
    expect(screen.getByText("Agent 5").closest("button")).toHaveAttribute("data-agent-status", "idle");
    expect(screen.queryByText("Agent 6")).toBeNull();
  });
});
