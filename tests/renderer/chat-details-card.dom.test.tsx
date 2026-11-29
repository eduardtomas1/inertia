import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceHeader } from "../../src/renderer/src/components/WorkspaceHeader";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import {
  CHAT_DETAILS_STORAGE_KEY,
  resetChatDetailsStateForTests,
} from "../../src/renderer/src/components/workspace-header/details/chatDetailsState";
import { resolveChatDetailsMode } from "../../src/renderer/src/components/workspace-header/details/chatDetailsPlacement";
import { isChatDetailsShortcut } from "../../src/renderer/src/components/workspace-header/details/ChatDetails";
import { conversation } from "./composer-fixtures";
import { PARENT, agentId, child, minutesAgo, parentShell, turn } from "./delegated-agents-fixtures";

type HeaderProps = ComponentProps<typeof WorkspaceHeader>;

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

function mockLayout(columnWidth: number, columnHeight = 800): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("workspace-header")) return rect(280, 0, columnWidth + 120, 48);
    if (this.classList.contains("workspace-chat-column")) return rect(280, 49, columnWidth, columnHeight);
    return rect(0, 0, 0, 0);
  });
}

async function toggleButton(): Promise<HTMLElement> {
  return screen.findByRole("button", { name: "Toggle chat details" });
}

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
    await user.click(within(workspace).getByRole("button", { name: "Add project action" }));
    expect(onOpenFolder).toHaveBeenCalledOnce();
    expect(onOpenInEditor).toHaveBeenCalledExactlyOnceWith("vscode");
    expect(onAddAction).toHaveBeenCalledOnce();
    const lineage = within(card).getByRole("region", { name: "Lineage · 1 running" });
    await user.click(within(lineage).getByText("Agent 2"));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(agentId(2), "primary");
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
    expect(card.parentElement).toHaveClass("workspace-header");
    expect(card.style.top).toBe("61px");
    expect(card.style.right).toBe("132px");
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

  it("stays visible as a popover when opening an agent narrows the chat, but not on a later unrelated resize", async () => {
    const user = userEvent.setup();
    mockLayout(1200);
    const openAgent = vi.fn<OpenDelegatedAgent>(() => {
      vi.restoreAllMocks();
      mockLayout(900);
      window.dispatchEvent(new Event("resize"));
    });
    frame(props({ details: { conversations: [parentShell, child(1, { latestTurn: turn("running", minutesAgo(3)) })], openAgent } }));
    const card = await screen.findByRole("complementary", { name: "Chat details" });
    await user.click(await within(card).findByText("Agent 1"));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(agentId(1), "primary");
    const popover = await screen.findByRole("dialog", { name: "Chat details" });
    expect(popover).toHaveAttribute("data-chat-details-placement", "popover");
    expect(popover).not.toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
    vi.restoreAllMocks();
    mockLayout(1200);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(await screen.findByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
    vi.restoreAllMocks();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000);
    mockLayout(900);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(screen.queryByRole("complementary", { name: "Chat details" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Chat details" })).toBeNull();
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
});
